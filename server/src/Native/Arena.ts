/*
    DiepCustom - custom tank game server that shares diep.io's WebSocket protocol
    Copyright (C) 2022 ABCxFF (github.com/ABCxFF)

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as published
    by the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program. If not, see <https://www.gnu.org/licenses/>
*/

import GameServer from "../Game";
import ShapeManager from "../Misc/ShapeManager";
import BossManager from "../Misc/BossManager";
import TankBody from "../Entity/Tank/TankBody";
import type LivingEntity from "../Entity/Live";
import type { DamageKind } from "../Entity/Live";
import type { CombatActorRef, KillAttribution } from "../coretank/damage";
import type { DamageReactionSplit } from "../coretank/elementCombat";
import type { Reaction } from "../../../shared/src/catalog/affinities";
import ArenaCloser from "../Entity/Misc/ArenaCloser";
import AbstractBoss from "../Entity/Boss/AbstractBoss";

import { VectorAbstract } from "../Physics/Vector";
import { ArenaGroup, TeamGroup } from "./FieldGroups";
import { SERVER_NOTIFICATION_IDS, pvp, type Multipliers, type CompactLoadout, type WallOutline } from "../../../shared/src";
import { limitPush, type Push } from "../../../shared/src/mobForces";
import { Entity } from "./Entity";
import { Color, ArenaFlags, CameraFlags, Tank, ValidScoreboardIndex } from "../Const/Enums";
import { PI2, randomFrom, saveToLog } from "../util";
import { TeamEntity, TeamGroupEntity } from "../Entity/Misc/TeamEntity";

import Client from "../Client";
import type { AccountStore } from "../accounts/store";

import { countdownDuration, factorySpawnChance, scoreboardUpdateInterval } from "../config";

export interface CombatDamageSettledEvent {
    readonly victim: LivingEntity;
    readonly source: LivingEntity | null;
    readonly sourceActor: CombatActorRef | null;
    readonly amount: number;
    readonly isWeapon: boolean;
    readonly isSkill: boolean;
    readonly isPoison: boolean;
    readonly isReaction: boolean;
    readonly reactionKind: Reaction | null;
    readonly reactionSplits?: readonly DamageReactionSplit[];
    readonly weaponIndex: number;
    readonly meterShotId: number;
    readonly skillSlot: "active" | "passive" | null;
}

export const enum ArenaState {
    /** Countdown, waiting for players screen */
    COUNTDOWN = -1,
    /** Alive, open */
    OPEN = 0,
    /** Game ended - someone won */
    OVER = 1,
    /** Lobby starts to close */
    CLOSING = 2,
    /** Lobby closed */
    CLOSED = 3,
}

/**
 * The Arena Entity, sent to the client and also used for internal calculations.
 */
export default class ArenaEntity extends Entity implements TeamGroupEntity {
    public readonly multipliers: Multipliers = pvp;
    public readonly playerDamage?: (source: LivingEntity, target: LivingEntity, kind: DamageKind) => number;
    /** A mode may replace the usual last-attacker disconnect rule. */
    public disconnectDeath?(tank: TankBody): { killer: CombatActorRef | null } | null;
    /** Gamemode id to be used for gamemode listing */
    public static GAMEMODE_ID: string | null = null;

    /** Always existant arena field group. Present in all arenas. */
    public arenaData: ArenaGroup = new ArenaGroup(this);

    public teamData: TeamGroup = new TeamGroup(this);

    /** Cached width of the arena. Not sent to the client directly. */
    public width: number;

    /** Cached height of the arena. Not sent to the client directly. */
    public height: number;

    /** Whether or not the arena allows new players to spawn. */
    public state: ArenaState = ArenaState.COUNTDOWN;

    public shapeScoreRewardMultiplier: number = 1;

    /** Walls of any shape that belong to the map (Expedition). Other modes place MazeWall entities. */
    public walls: WallOutline | null = null;
    /** The same walls together with the map's water, for whatever `stopsAtWater`. */
    public shores: WallOutline | null = null;
    /** The same once more with the shortcuts closed, for whatever does not `entersShortcuts`. */
    public mobWalls: WallOutline | null = null;
    /** Everything but the lakes, for whatever `staysInWater`. */
    public banks: WallOutline | null = null;

    public get domeGrid(): import("../../../shared/src/domes").DomeGrid | undefined { return undefined; }
    public closedGate(_tank: TankBody): boolean { return false; }
    /** Whether a unit stands where it is safe and may not fire (Expedition). */
    public updateShelter?(unit: LivingEntity, tick: number, collect?: boolean): void;
    /** Decoys from programmable barrels have no place in the core deployable limit. */
    public programDecoys?: Set<LivingEntity>;
    public onBeaconChanged?(tank: TankBody): void;

    /** Fields and Sandbox share one limit, including forces applied before the arena ticks. */
    protected readonly pushes = new WeakMap<LivingEntity, Push & { tick: number }>();
    public push(tank: LivingEntity, { x, y }: Push) {
        const old = this.pushes.get(tank), tick = this.game.tick;
        const before = old?.tick === tick ? old : { x: 0, y: 0 };
        const after = { x: before.x + x, y: before.y + y, tick };
        this.pushes.set(tank, after);
        const from = limitPush(before), to = limitPush(after);
        const drive = (tank as TankBody).cameraEntity?.cameraData.values.movementSpeed ?? 1;
        tank.applyExternalKnockback(drive * (to.x - from.x), drive * (to.y - from.y));
    }

    /** Whether a point is in a hidden way, where nobody fights (Expedition). */
    public shortcutAt(_x: number, _y: number): boolean {
        return false;
    }

    /** Maximum concurrent clients permitted in this room (`Infinity` = unlimited by default). */
    public maxPlayers: number = Infinity;

    /** When true, suppresses per-killer `notify.kill` toast because the mode broadcasts its own room kill feed. */
    public suppressesPersonalKillToast: boolean = false;

    /** The boss spawner. Disabled globally across CoreTank modes (docs/plan/05-modes.md). */
    public bossManager: BossManager | null = null;

    /** Scoreboard leader */
    public leader: TankBody | null = null;

    /** Controller of all shapes in the arena. */
    protected shapes = new ShapeManager(this);

    /** Exposes the room's ShapeManager for inspection/testing. */
    public get shapeManager(): ShapeManager {
        return this.shapes;
    }

    /** Mode-specific score awarded when a player kills `victim`. */
    public getKillScoreReward(victim: LivingEntity): number {
        return victim.scoreReward;
    }

    /** Optional mode hook invoked right after `TankBody` is constructed and before `applyLoadout()` creates turrets/barrels/shields. */
    public assignTeamBeforeLoadout(_tank: TankBody, _client: Client): void {}

    /** Optional mode hook invoked inside `Client.acceptClient()` once `client.camera` exists (before BuildInfo sync). */
    public onClientAccepted(_client: Client): void {}

    /** Optional mode hook invoked when a real player-tank kill attribution is emitted. */
    public onKillAttributed(_attribution: KillAttribution): void {}

    /** Optional mode hook invoked when a player tank loses HP from settled damage. */
    public onTankDamaged(_victim: LivingEntity, _amount: number, _sourceActor: CombatActorRef | null): void {}

    /** Optional mode hook invoked when a tank-mounted weapon barrel emits a projectile/drone/minion (Sandbox DamageMeter). */
    public onWeaponProjectileFired(_ownerTank: TankBody, _weaponIndex: number, _shotId: number): void {}

    /** Optional mode hook invoked whenever any enemy unit takes settled damage (Sandbox & Fields DamageMeter). */
    public onCombatDamageSettled(_event: CombatDamageSettledEvent): void {}

    /** Optional mode hook for non-cheat training dummy meter commands (`reset` | `close`). */
    public handleTrainingMeterCommand(_client: Client, _action: "reset" | "close"): void {}

    /** Optional mode hook run once per tick right after all entities and cameras finish updating. */
    public afterCamerasTick(_tick: number): void {}

    /** The other tanks that a Repair Beam of this one may heal: those of its team. */
    public matesOf(tank: TankBody): TankBody[] {
        const { team } = tank.relationsData.values, mates: TankBody[] = [];
        for (const client of team ? this.game.clients : []) {
            const other = client.camera?.cameraData.values.player as TankBody | null | undefined;
            if (Entity.exists(other) && other !== tank && other.relationsData?.values.team === team && TankBody.isTank(other)) mates.push(other);
        }
        return mates;
    }

    /** Whether `client` is currently permitted to spawn. */
    public canClientSpawnNow(_client: Client): boolean {
        return true;
    }

    /** Whether `client` may manually dismiss the death screen via ServerBound.ToRespawn. */
    public canClientDismissDeathScreen(_client: Client): boolean {
        return true;
    }

    /** Whether this mode handles the respawn request on the death screen. */
    public respawnAtCheckpoint(_client: Client): boolean { return false; }
    public respawnAtMate(_client: Client, _id: number): void {}
    public travel(_client: Client, _checkpoint: number, _zone?: number): void {}
    public commitPassage(_client: Client, _ticket: string): void {}
    public handleSpiral(_client: Client, _payload: string): void {}

    public refreshGear(_client: Client): void {}
    public inviteToSquad(_client: Client, _entity: number): void {}
    public inviteToSquadByName(_client: Client, _name: string): void {}
    public answerSquadInvite(_client: Client, _id: number, _accept: boolean): void {}
    /** Resolve the requested account build for the spawn queue and again just before construction. */
    public resolveSpawnLoadout(client: Client, id: string): ReturnType<AccountStore["resolveLoadout"]> | null {
        return client.accounts!.resolveLoadout(client.accountId, id, undefined, this.multipliers === pvp);
    }
    public tryLiveLoadout(_client: Client, _loadout: CompactLoadout): boolean { return false; }

    /** Optional mode hook invoked when a player's tank dies outside standard damage attribution (e.g. suicide key). */
    public onPlayerTankDied(_client: Client, _tank: TankBody): void {}

    /** Optional mode hook invoked once a player's tank is fully set up and placed (`Client.createAndSpawnPlayer`). */
    public onPlayerTankSpawned(_client: Client, _tank: TankBody): void {}

    /**
     * Mode hook invoked after a client disconnects while their tank was alive (docs/plan/05-modes.md).
     * `countedAsDeath` follows the mode's disconnect rule (default: attacked in the last eight seconds).
     */
    public onPlayerDisconnectedAlive(
        _client: Client,
        _tank: TankBody,
        _countedAsDeath: boolean
    ): void {}

    /** Mode hook invoked for every terminating client (alive, death-screen, or lobby) before its camera is deleted. */
    public onClientDisconnected(_client: Client): void {}

    /** Padding between arena size and maximum movement border. */
    public ARENA_PADDING: number = 200;

    public constructor(game: GameServer) {
        super(game);

        this.updateBounds(this.width = 22300, this.height = 22300);

        this.arenaData.values.topY = -this.height / 2;
        this.arenaData.values.bottomY = this.height / 2;
        this.arenaData.values.leftX = -this.width / 2;
        this.arenaData.values.rightX = this.width / 2;

        this.arenaData.values.flags = ArenaFlags.gameReadyStart;
        this.arenaData.values.playersNeeded = 0;
        this.arenaData.values.ticksUntilStart = countdownDuration;

        this.teamData.values.teamColor = Color.Neutral;
    }

    /** Returns if the arena is open */
    public isOpen(): boolean {
        return this.state === ArenaState.OPEN;
    }

    /** Returns if the arena is counting down to open */
    public isCountingDown(): boolean {
        return this.state === ArenaState.COUNTDOWN;
    }

    /** Returns if the arena game is over */
    public isGameOver(): boolean {
        return this.state === ArenaState.OVER;
    }

    /** Returns if the arena is closing */
    public isClosing(): boolean {
        return this.state === ArenaState.CLOSING;
    }

    /** Returns if the arena is closed */
    public isClosed(): boolean {
        return this.state === ArenaState.CLOSED;
    }

    /**
     * Finds a spawnable location on the map within the given width and height.
     */
     public findSpawnLocation(width: number = this.width, height: number = this.height): VectorAbstract {
        const pos = {
            x: ~~(Math.random() * width - width / 2),
            y: ~~(Math.random() * height - height / 2),
        }

        for (let i = 0; i < 20; ++i) {
            if (!this.isValidSpawnLocation(pos.x, pos.y)) {
                pos.x = ~~(Math.random() * width - width / 2);
                pos.y = ~~(Math.random() * height - height / 2);
                continue;
            }

            // If there is any tank within 1000 units, find a new position
            const entity = this.game.entities.collisionManager.getFirstMatch(pos.x, pos.y, 1000, 1000, (entity) => {
                if (!(TankBody.isTank(entity) || AbstractBoss.isBoss(entity))) return false;

                const dX = entity.positionData.values.x - pos.x;
                const dY = entity.positionData.values.y - pos.y;

                return (dX * dX + dY * dY) < 1_000_000; // 1000^2
            });

            if (entity) {
                pos.x = ~~(Math.random() * width - width / 2);
                pos.y = ~~(Math.random() * height - height / 2);
                continue;
            }

            break;
        }

        return pos;
    }
    
    public findPlayerSpawnLocation(): VectorAbstract {
        let pos = this.findSpawnLocation();
        for (let i = 0; i < 20; ++i) {
            if (
                Math.max(pos.x, pos.y) < this.arenaData.values.rightX / 2 &&
                Math.min(pos.x, pos.y) > this.arenaData.values.leftX / 2
            ) {
                pos = this.findSpawnLocation(); // Players spawn away from the center
                continue;
            }
            break;
        }
        return pos;
    }

    /** Checks if players or shapes can spawn at the given coordinates. */
    public isValidSpawnLocation(x: number, y: number): boolean {
        // Override in gamemode files
        return true;
    }

    /**
     * Updates the scoreboard / leaderboard arena fields.
     */
    protected updateScoreboard(scoreboardPlayers: TankBody[]) {
        const scoreboardCount = this.arenaData.scoreboardAmount = (this.arenaData.values.flags & ArenaFlags.hiddenScores) ? 0 : Math.min(scoreboardPlayers.length, 10);

        if (!scoreboardCount) {
            this.leader = null;
            if (this.arenaData.values.flags & ArenaFlags.showsLeaderArrow) {
                this.arenaData.flags ^= ArenaFlags.showsLeaderArrow;
            }
            this.arenaData.leaderX = 0;
            this.arenaData.leaderY = 0;

            return;
        }

        scoreboardPlayers.sort((p1, p2) => p2.scoreData.values.score - p1.scoreData.values.score);
        this.leader = scoreboardPlayers[0];
        
        this.arenaData.flags |= ArenaFlags.showsLeaderArrow;
        for (let i: ValidScoreboardIndex = 0; i < scoreboardCount; i = (i + 1) as ValidScoreboardIndex) {
            const player = scoreboardPlayers[i];
            
            if (player.styleData.values.color === Color.Tank) this.arenaData.values.scoreboardColors[i] = Color.ScoreboardBar;
            else this.arenaData.values.scoreboardColors[i] = player.styleData.values.color;
            this.arenaData.values.scoreboardNames[i] = player.nameData.values.name;
            this.arenaData.values.scoreboardScores[i] = Math.round(player.scoreData.values.score);
            // _currentTank only since ts ignore
            this.arenaData.values.scoreboardTanks[i] = player['_currentTank'];
        }
    }

    /** Updates scoreboard and finalizes CLOSING of arena */
    protected updateArenaState() {
        if ((this.game.tick % scoreboardUpdateInterval) !== 0) return;

        const players = this.getAlivePlayers();
        // Sorts them too DONT FORGET
        this.updateScoreboard(players);
        
        if (players.length === 0 && this.state === ArenaState.CLOSING) {
            this.state = ArenaState.CLOSED;

            // This is a one-time, end of life event, so we just use setTimeout
            setTimeout(() => {
                this.game.end();
            }, 10000);
            return;
        }
    }

    /** Deals with countdown screen and game start logic. */
    public manageCountdown() {
        const isReady = this.arenaData.values.flags & ArenaFlags.gameReadyStart;

        if (this.state === ArenaState.COUNTDOWN && isReady) {
            this.arenaData.ticksUntilStart--;
            if (this.arenaData.values.ticksUntilStart < 0) {
                this.onGameStarted();
            }
        }

        for (const [client, pending] of this.game.clientsAwaitingSpawn) {
            const camera = client.camera;
            if (!Entity.exists(camera)) continue;

            if (this.state === ArenaState.COUNTDOWN) {
                // If the game has not yet started, display countdown and keep this client in the waiting list
                camera.cameraData.flags = CameraFlags.gameWaitingStart;
                continue;
            }

            // Otherwise, proceed as usual
            client.createAndSpawnPlayer(pending.name, pending.loadout);

            if (camera.cameraData.values.flags & CameraFlags.gameWaitingStart) { // Hide countdown screen
                camera.cameraData.values.flags &= ~CameraFlags.gameWaitingStart;
            }

            // Remove this client from waiting list once this is done
            this.game.clientsAwaitingSpawn.delete(client);
        }
    }

    /** Returns all alive, player controlled tanks. */
    public getAlivePlayers() {
        const players: TankBody[] = [];
        for (const client of this.game.clients) {
            const entity = client.camera?.cameraData.values.player;

            if (Entity.exists(entity) && TankBody.isTank(entity) && !entity.deletionAnimation) players.push(entity);
        }
        return players;
    }

    /** Returns all alive, player controlled tanks on the given team */
    public getTeamPlayers(team: TeamGroupEntity) {
        const players = this.getAlivePlayers();
        const teamPlayers: TankBody[] = [];
        for (let i = 0; i < players.length; ++i) {
            const entity = players[i];

            if (entity.relationsData.values.team === team) teamPlayers.push(entity);
        }
        return teamPlayers;
    }

    /**
     * Updates the size of the map. It should be the only way to modify arena size.
     */
    public updateBounds(arenaWidth: number, arenaHeight: number) {
        this.width = arenaWidth;
        this.height = arenaHeight;

        this.arenaData.topY = -arenaHeight / 2;
        this.arenaData.bottomY = arenaHeight / 2;
        this.arenaData.leftX = -arenaWidth / 2;
        this.arenaData.rightX = arenaWidth / 2;
    }

    /**
     * Allows the arena to decide how players are spawned into the game.
     */
    public spawnPlayer(tank: TankBody, client: Client) {
        const success = this.attemptFactorySpawn(tank);
        if (success) return; // This player was spawned from a factory instead

        const { x, y } = this.findPlayerSpawnLocation();

        tank.positionData.values.x = x;
        tank.positionData.values.y = y;
    }
    
    public attemptFactorySpawn(tank: TankBody): boolean {
        if (Math.random() > factorySpawnChance) return false;

        const team = tank.relationsData.values.team;
        if (!TeamEntity.isTeam(team)) return false;

        const teammates = this.getTeamPlayers(team);
        const factories: TankBody[] = [];

        for (const teammate of teammates) {
            if (teammate.currentTank === Tank.Factory && !teammate.deletionAnimation) {
                factories.push(teammate);
            }
        }

        if (factories.length === 0) return false; // No available factories on this team, spawn as usual

        const factory = randomFrom(factories);

        const { x, y } = factory.getWorldPosition();
        const barrel = factory.barrels[0];
        const shootAngle = barrel.definition.angle + factory.positionData.values.angle;

        tank.positionData.values.x = x + (Math.cos(shootAngle) * barrel.physicsData.values.size) - Math.sin(shootAngle) * barrel.definition.offset * factory.scaleFactor;
        tank.positionData.values.y = y + (Math.sin(shootAngle) * barrel.physicsData.values.size) + Math.cos(shootAngle) * barrel.definition.offset * factory.scaleFactor;
        tank.addVelocity(shootAngle, 25);

        return true;
    }

    /**
     * Closes the arena.
     */
    public close() {
        for (const client of this.game.clients) {
            client.notify("{}", 0xFF0000, -1, SERVER_NOTIFICATION_IDS.ARENA_CLOSED);
        }

        this.state = ArenaState.CLOSING;
        this.arenaData.flags |= ArenaFlags.noJoining;

        const acCount = Math.floor(Math.sqrt(this.width) / 10);
        const radius = this.width * Math.SQRT1_2 + 5000;
        for (let i = 0; i < acCount; ++i) {
            const ac = new ArenaCloser(this.game);

            const angle = (i / acCount) * PI2;
            ac.positionData.values.x = Math.cos(angle) * radius;
            ac.positionData.values.y = Math.sin(angle) * radius;
            ac.positionData.values.angle = angle + Math.PI;
        }

        saveToLog("Arena Closing", "Arena running at `" + this.game.gamemode + "` is now closing.", 0xFFE869);
    }

    /** This code will be executed once per game, when the countdown ends and players are spawned into the game. */
    public onGameStarted() {
        this.state = ArenaState.OPEN;
    }

    public tick(tick: number) {
        this.shapes.tick();
        this.updateArenaState();
        this.manageCountdown();
        this.updateLeader();

        this.bossManager?.tick(tick);
    }

    protected updateLeader() {
        if (this.leader && (!Entity.exists(this.leader) || this.leader.deletionAnimation)) {
            this.leader = null;
            if (this.arenaData.values.flags & ArenaFlags.showsLeaderArrow) {
                this.arenaData.flags &= ~ArenaFlags.showsLeaderArrow;
            }
            this.arenaData.leaderX = 0;
            this.arenaData.leaderY = 0;
        } else if (this.leader && (this.arenaData.values.flags & ArenaFlags.showsLeaderArrow)) {
            this.arenaData.leaderX = this.leader.positionData.values.x;
            this.arenaData.leaderY = this.leader.positionData.values.y;
        }

    }
}
