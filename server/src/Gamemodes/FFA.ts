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

import type GameServer from "../Game";
import type Client from "../Client";
import ArenaEntity, { ArenaState } from "../Native/Arena";
import ShapeManager, { computeAreaScaledShapeCount } from "../Misc/ShapeManager";
import type LivingEntity from "../Entity/Live";
import TankBody from "../Entity/Tank/TankBody";
import type { KillAttribution } from "../coretank/damage";
import { FFA_LIFE_GRACE_TICKS, LifeLog, getMatchLogWriter, matchLogHeader, type CombatDamageEvent } from "../coretank/matchLog";
import { tps } from "../config";
import { ClientBound } from "../Const/Enums";

/** Public FFA room capacity (docs/plan/05-modes.md). */
export const FFA_MAX_PLAYERS = 30;
/** Square arena side length bounds (units). */
export const FFA_MIN_ARENA_SIZE = 6000;
export const FFA_MAX_ARENA_SIZE = 16000;
/** Base side-length factor: clamp(3000 * sqrt(online), 6000, 16000), floored to 100. */
export const FFA_ARENA_SIZE_PER_SQRT_PLAYER = 3000;
/** Resize cadence: once per second (25 ticks at 25 tps). */
export const FFA_RESIZE_INTERVAL_TICKS = tps;
/** FFA kill score reward: 300 + 30% of victim's score at death. */
export const FFA_KILL_BASE_SCORE = 300;
export const FFA_KILL_VICTIM_SCORE_RATIO = 0.3;

/**
 * Compute FFA square map side length from connected client count:
 *   clamp(3000 * sqrt(max(1, onlineCount)), 6000, 16000), floored to multiples of 100.
 */
export function computeFfaArenaSize(onlineCount: number): number {
    const n = Math.max(1, Math.floor(onlineCount));
    const raw = FFA_ARENA_SIZE_PER_SQRT_PLAYER * Math.sqrt(n);
    const clamped = Math.max(FFA_MIN_ARENA_SIZE, Math.min(FFA_MAX_ARENA_SIZE, raw));
    return Math.floor(clamped / 100) * 100;
}

/**
 * Compute FFA kill score reward: 300 + round(30% of victim's score at death).
 */
export function computeFfaKillScore(victimScore: number): number {
    return FFA_KILL_BASE_SCORE + Math.round(Math.max(0, victimScore) * FFA_KILL_VICTIM_SCORE_RATIO);
}

/**
 * Scales FFA shape count proportionally with current square arena area at diep's original density.
 */
export class FFAShapeManager extends ShapeManager {
    protected override get wantedShapes(): number {
        return computeAreaScaledShapeCount(this.arena.width, this.arena.height, 1);
    }
}

/**
 * FFA Gamemode Arena (docs/plan/05-modes.md)
 */
export default class FFAArena extends ArenaEntity {
    static override GAMEMODE_ID: string = "ffa";

    public override maxPlayers: number = FFA_MAX_PLAYERS;
    protected override shapes: ShapeManager = new FFAShapeManager(this);

    /** Match log: one line per life, written FFA_LIFE_GRACE_TICKS after it ends (docs/plan/07-delivery.md). */
    private readonly rewards = new WeakMap<TankBody, number>();
    public readonly lifeLog: LifeLog;

    public constructor(game: GameServer) {
        super(game);

        this.bossManager = null;
        this.state = ArenaState.OPEN;
        this.arenaData.values.ticksUntilStart = 0;
        this.setFfaArenaSize(this.game.clients.size);

        this.lifeLog = new LifeLog(game, {
            graceTicks: FFA_LIFE_GRACE_TICKS,
            onFlush: (life, record) => {
                const writer = getMatchLogWriter();
                writer?.append({ ...matchLogHeader(this.game, "ffa", writer.now()), name: life.name, alloyReward:this.rewards.get(life.tank) ?? 0, ...record });
            },
        });
    }

    protected override updateScoreboard(players: TankBody[]) {
        super.updateScoreboard(players);
        const rows = players.slice(0,this.arenaData.values.scoreboardAmount).map(p => p.power);
        this.game.broadcast().u8(ClientBound.PvpPower).stringNT(JSON.stringify({rows})).send();
    }

    public override onPlayerTankSpawned(client: Client, tank: TankBody): void {
        this.lifeLog.begin(client, tank);
    }

    public override onCombatDamageSettled(event: CombatDamageEvent): void {
        this.lifeLog.recordDamage(event);
    }

    public override onKillAttributed(attribution: KillAttribution): void {
        this.lifeLog.recordKill(attribution);
        const {victim,killer} = attribution;
        if (!TankBody.isTank(victim) || !killer?.ownerTank || !killer.ownerTank.power) return;
        const target = victim.cameraEntity.getClient()?.accountId;
        if (target) {
            const amount = killer.ownerCamera?.getClient()?.rewardPvp({victim:target,power:killer.ownerTank.power,opponent:victim.power});
            if (amount) this.rewards.set(killer.ownerTank,(this.rewards.get(killer.ownerTank) ?? 0)+amount);
        }
    }

    public override onPlayerTankDied(_client: Client, tank: TankBody): void {
        this.lifeLog.end(tank, "killed");
    }

    public override onPlayerDisconnectedAlive(_client: Client, tank: TankBody): void {
        this.lifeLog.end(tank, "left");
    }

    /** An empty room stops ticking (`GameServer`), so the last lives are written now instead of after the grace period. */
    public override onClientDisconnected(): void {
        if (this.game.clients.size === 0) this.lifeLog.flushAll();
    }

    public setFfaArenaSize(onlineCount: number): void {
        const size = computeFfaArenaSize(onlineCount);
        this.updateBounds(size, size);
    }

    public override getKillScoreReward(victim: LivingEntity): number {
        if (TankBody.isTank(victim)) {
            return computeFfaKillScore(victim.scoreData.values.score);
        }
        return victim.scoreReward;
    }

    public override tick(tick: number): void {
        if (tick % FFA_RESIZE_INTERVAL_TICKS === 0) {
            this.setFfaArenaSize(this.game.clients.size);
        }
        this.lifeLog.tick(tick);

        super.tick(tick);
    }
}
export class NoviceFFA extends FFAArena {
    static override GAMEMODE_ID = "ffa-novice";
}
