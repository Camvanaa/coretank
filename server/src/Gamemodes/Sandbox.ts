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

import {
    SANDBOX_ARENA_SIZE,
    SANDBOX_CMD_RATE_LIMIT_PER_SEC,
    SANDBOX_DUMMY_MAX_COUNT,
    SANDBOX_MAX_PLAYERS_PER_ROOM,
    SANDBOX_SHAPE_DENSITY_MULTIPLIER,
    SANDBOX_SHAPES_BATCH_MAX,
    SANDBOX_SHAPES_ROOM_MAX,
    SERVER_NOTIFICATION_IDS,
    validateLoadout,
    type CompactLoadout,
    type DamageNumberEvent,
    type DummyDpsEntry,
    type StatTuple,
} from "../../../shared/src";
import type Client from "../Client";
import { ArenaFlags, CameraFlags, InputFlags } from "../Const/Enums";
import LivingEntity from "../Entity/Live";
import ObjectEntity from "../Entity/Object";
import AbstractShape from "../Entity/Shape/AbstractShape";
import Pentagon from "../Entity/Shape/Pentagon";
import Square from "../Entity/Shape/Square";
import Triangle from "../Entity/Shape/Triangle";
import TankBody from "../Entity/Tank/TankBody";
import type GameServer from "../Game";
import ShapeManager, { computeAreaScaledShapeCount } from "../Misc/ShapeManager";
import ArenaEntity, { ArenaState } from "../Native/Arena";
import type { CameraEntity } from "../Native/Camera";
import { Entity } from "../Native/Entity";
import type { CombatActorRef, KillAttribution } from "../coretank/damage";
import { DamageMeter } from "../coretank/sandbox/DamageMeter";
import { TargetDummy, type TargetDummyConfig } from "../coretank/sandbox/TargetDummy";
import { encodeDamageMeterPacket, encodeDamageNumbersPacket } from "../coretank/sandbox/packets";
import { PI2, constrain } from "../util";

export interface SandboxClientState {
    godMode: boolean;
    noCooldown: boolean;
    tempStats: StatTuple | null;
    lastDeathPos: { x: number; y: number } | null;
    pendingRespawnPos: { x: number; y: number } | null;
    cmdTimestampsMs: number[];
    rateLimitedBurstNotified: boolean;
}

export interface SpawnShapesResult {
    readonly spawned: number;
    readonly totalAfter: number;
    readonly cappedByRoom: boolean;
}

/**
 * Sandbox ShapeManager (docs/plan/05-modes.md):
 * - Fixed 40% of FFA density on the 5000 x 5000 map (~20 shapes)
 * - Supports manual `ct_shapes [count|clear]` spawning around a player (max 50/call, max 200/room, diep proportions)
 * - `clear` removes all shapes in the room and pauses auto-refill until shapes are spawned again
 */
export class SandboxShapeManager extends ShapeManager {
    /** Paused by `ct_shapes clear` so cleared arenas stay clean until the player spawns shapes again. */
    public autoRefill: boolean = true;

    protected override get wantedShapes(): number {
        return computeAreaScaledShapeCount(
            SANDBOX_ARENA_SIZE,
            SANDBOX_ARENA_SIZE,
            SANDBOX_SHAPE_DENSITY_MULTIPLIER
        );
    }

    public override tick(): void {
        if (!this.enabled || !this.autoRefill) return;
        super.tick();
    }

    /** Count every live shape in this Sandbox room (both auto-managed and manually spawned). */
    public countAllRoomShapes(): number {
        let count = 0;
        for (let id = 0; id <= this.game.entities.lastId; ++id) {
            const ent = this.game.entities.inner[id];
            if (Entity.exists(ent) && ent instanceof AbstractShape && !ent.deletionAnimation) {
                count++;
            }
        }
        return count;
    }

    /**
     * Spawn shapes around `(centerX, centerY)` following diep's field proportions
     * (4% Pentagon, 16% Triangle, 80% Square), capped at 50/call and 200 total in room.
     */
    public spawnShapesAround(centerX: number, centerY: number, requestedCount: number): SpawnShapesResult {
        this.autoRefill = true;
        const batch = Math.min(SANDBOX_SHAPES_BATCH_MAX, Math.max(1, Math.floor(requestedCount)));
        const existing = this.countAllRoomShapes();
        const allowed = Math.max(0, Math.min(batch, SANDBOX_SHAPES_ROOM_MAX - existing));

        const minX = this.arena.arenaData.values.leftX + 60;
        const maxX = this.arena.arenaData.values.rightX - 60;
        const minY = this.arena.arenaData.values.topY + 60;
        const maxY = this.arena.arenaData.values.bottomY - 60;

        for (let i = 0; i < allowed; i++) {
            const angle = Math.random() * PI2;
            const dist = 160 + Math.random() * 380;
            const sx = constrain(centerX + Math.cos(angle) * dist, minX, maxX);
            const sy = constrain(centerY + Math.sin(angle) * dist, minY, maxY);

            const rand = Math.random();
            let shape: AbstractShape;
            if (rand < 0.04) {
                shape = new Pentagon(this.game);
            } else if (rand < 0.2) {
                shape = new Triangle(this.game);
            } else {
                shape = new Square(this.game);
            }
            shape.positionData.values.x = sx;
            shape.positionData.values.y = sy;
            shape.relationsData.values.owner = shape.relationsData.values.team = this.arena;
            shape.scoreReward = 0;
        }

        const totalAfter = existing + allowed;
        return {
            spawned: allowed,
            totalAfter,
            cappedByRoom: totalAfter >= SANDBOX_SHAPES_ROOM_MAX,
        };
    }

    /** Remove every shape in this Sandbox room immediately and pause auto-refill. */
    public clearAllRoomShapes(): number {
        this.autoRefill = false;
        let removed = 0;
        for (let id = 0; id <= this.game.entities.lastId; ++id) {
            const ent = this.game.entities.inner[id];
            if (Entity.exists(ent) && ent instanceof AbstractShape) {
                ent.destroy(false);
                removed++;
            }
        }
        this.shapes.length = 0;
        return removed;
    }
}

/**
 * Private Sandbox Gamemode Arena (docs/plan/05-modes.md):
 * - Fixed 5000 x 5000 arena, max 4 players, score always 0
 * - Players in the same room are mutually hostile (like FFA)
 * - Supports live hot-swap loadouts, sandbox toggles (`ct_god`, `ct_nocd`), `ct_clear`,
 *   `ct_shapes`, `ct_stats`, `ct_respawn` (in-place respawn), and 5 cmd/sec rate limiting
 */
export default class SandboxArena extends ArenaEntity {
    static override GAMEMODE_ID: string = "sandbox";

    /** Injectable wall clock for deterministic rate-limit testing. */
    public clock: () => number = () => Date.now();

    protected override shapes: SandboxShapeManager = new SandboxShapeManager(this);
    private readonly clientStates = new Map<Client, SandboxClientState>();
    private readonly dummies: TargetDummy[] = [];
    private readonly removedDummyKeys: number[] = [];
    private readonly damageMeters = new Map<CameraEntity, DamageMeter>();

    public constructor(game: GameServer) {
        super(game);

        this.bossManager = null;
        this.maxPlayers = SANDBOX_MAX_PLAYERS_PER_ROOM;
        this.shapeScoreRewardMultiplier = 0;
        this.arenaData.values.flags |= ArenaFlags.canUseCheats;
        this.state = ArenaState.OPEN; // Sandbox starts instantly, no countdown

        this.updateBounds(SANDBOX_ARENA_SIZE, SANDBOX_ARENA_SIZE);
    }

    public get sandboxShapes(): SandboxShapeManager {
        return this.shapes;
    }

    /** Sandbox is strictly unscored (score always stays 0). */
    public override getKillScoreReward(): number {
        return 0;
    }

    public getClientState(client: Client): SandboxClientState {
        let st = this.clientStates.get(client);
        if (!st) {
            st = {
                godMode: false,
                noCooldown: false,
                tempStats: null,
                lastDeathPos: null,
                pendingRespawnPos: null,
                cmdTimestampsMs: [],
                rateLimitedBurstNotified: false,
            };
            this.clientStates.set(client, st);
        }
        return st;
    }

    /**
     * Sliding 1-second rate limiter (max 5 commands/sec per player; covers `ct_*` commands,
     * toolbar buttons, and live loadout hot-swaps). Emits a single localized warning per burst.
     */
    public consumeCommandQuota(client: Client): boolean {
        const st = this.getClientState(client);
        const now = this.clock();
        const cutoff = now - 1000;
        while (st.cmdTimestampsMs.length > 0 && st.cmdTimestampsMs[0] <= cutoff) {
            st.cmdTimestampsMs.shift();
        }
        if (st.cmdTimestampsMs.length >= SANDBOX_CMD_RATE_LIMIT_PER_SEC) {
            if (!st.rateLimitedBurstNotified) {
                st.rateLimitedBurstNotified = true;
                client.notify(
                    JSON.stringify({ limit: SANDBOX_CMD_RATE_LIMIT_PER_SEC }),
                    0xffaa33,
                    3500,
                    SERVER_NOTIFICATION_IDS.SANDBOX_RATE_LIMIT
                );
            }
            return false;
        }
        st.cmdTimestampsMs.push(now);
        st.rateLimitedBurstNotified = false;
        return true;
    }

    /** Push synced toolbar state (`god`, `nocd`, `meter`, `hasDeathPos`, `hasTempStats`) to a Sandbox client. */
    public syncClientState(client: Client): void {
        if (client.terminated || !client.ws) return;
        const st = this.getClientState(client);
        const meterActive = Boolean(client.camera && this.damageMeters.get(client.camera)?.active);
        client.notify(
            JSON.stringify({
                god: st.godMode,
                nocd: st.noCooldown,
                meter: meterActive,
                hasDeathPos: st.lastDeathPos !== null,
                hasTempStats: st.tempStats !== null,
            }),
            0,
            0,
            SERVER_NOTIFICATION_IDS.SANDBOX_STATE
        );
    }

    public getDummies(): readonly TargetDummy[] {
        return this.dummies;
    }

    /** Spawn a Sandbox TargetDummy enforcing the per-room FIFO cap of 8 dummies. */
    public spawnDummy(config: TargetDummyConfig): TargetDummy {
        this.pruneDeletedDummies();
        while (this.dummies.length >= SANDBOX_DUMMY_MAX_COUNT) {
            const oldest = this.dummies.shift()!;
            if (Entity.exists(oldest) && !oldest.deletionAnimation) {
                this.removedDummyKeys.push(oldest.preservedEntityKey);
                oldest.destroy(false);
            }
        }
        const dummy = new TargetDummy(this.game, config);
        this.dummies.push(dummy);
        return dummy;
    }

    /** Remove all TargetDummies in this Sandbox room immediately. */
    public clearDummies(): number {
        let removed = 0;
        for (let i = 0; i < this.dummies.length; i++) {
            const dummy = this.dummies[i];
            if (Entity.exists(dummy)) {
                this.removedDummyKeys.push(dummy.preservedEntityKey);
                dummy.destroy(false);
                removed++;
            }
        }
        this.dummies.length = 0;
        return removed;
    }

    private pruneDeletedDummies(): void {
        for (let i = this.dummies.length - 1; i >= 0; i--) {
            const d = this.dummies[i];
            if (!Entity.exists(d) || d.hash === 0 || d.deletionAnimation) {
                this.removedDummyKeys.push(d.preservedEntityKey);
                this.dummies.splice(i, 1);
            }
        }
    }

    /** Obtain or create the DamageMeter bound to `camera` (usable by both live Clients and headless tests). */
    public getOrCreateMeterForCamera(camera: CameraEntity): DamageMeter {
        let meter = this.damageMeters.get(camera);
        if (!meter) {
            meter = new DamageMeter();
            this.damageMeters.set(camera, meter);
        }
        return meter;
    }

    /** Start/reset (`enabled=true`) or stop (`enabled=false`) a client's personal DamageMeter. */
    public setClientMeter(client: Client, enabled: boolean): boolean {
        const camera = client.camera;
        if (!Entity.exists(camera)) return false;
        const meter = this.getOrCreateMeterForCamera(camera);
        if (enabled) {
            const player = camera.cameraData.values.player;
            const loadout =
                (Entity.exists(player) && TankBody.isTank(player) ? player.loadout : null) ??
                client.nextLoadout;
            meter.start(loadout, this.game.tick);
        } else {
            meter.stop();
        }
        this.syncClientState(client);
        this.sendClientMeterSnapshot(client, meter, this.game.tick);
        meter.dirty = false;
        return meter.active;
    }

    private sendClientMeterSnapshot(client: Client, meter: DamageMeter, nowTick: number): void {
        if (client.terminated || !client.ws) return;
        client.send(encodeDamageMeterPacket(meter.buildSnapshot(nowTick)));
    }

    public override onClientAccepted(client: Client): void {
        this.getClientState(client);
        this.syncClientState(client);
        this.pruneDeletedDummies();
        if (this.dummies.length > 0 && client.ws && !client.terminated) {
            const dpsEntries: DummyDpsEntry[] = [];
            for (let i = 0; i < this.dummies.length; i++) {
                const d = this.dummies[i];
                dpsEntries.push({
                    entityKey: d.entityKey,
                    dps: d.getRollingDps(this.game.tick),
                });
            }
            client.send(encodeDamageNumbersPacket([], dpsEntries));
        }
    }

    public override onClientDisconnected(client: Client): void {
        this.clientStates.delete(client);
        if (client.camera) {
            this.damageMeters.delete(client.camera);
        }
    }

    public override onWeaponProjectileFired(ownerTank: TankBody, weaponIndex: number, shotId: number): void {
        const meter = this.damageMeters.get(ownerTank.cameraEntity);
        if (meter?.active) {
            meter.recordProjectileFired(weaponIndex, shotId);
        }
    }

    public override onCombatDamageSettled(event: {
        readonly victim: LivingEntity;
        readonly source: LivingEntity | null;
        readonly sourceActor: CombatActorRef | null;
        readonly amount: number;
        readonly isWeapon: boolean;
        readonly isSkill: boolean;
        readonly isPoison: boolean;
        readonly weaponIndex: number;
        readonly meterShotId: number;
        readonly skillSlot: "active" | "passive" | null;
    }): void {
        const attackerCam = event.sourceActor?.ownerCamera ?? event.sourceActor?.ownerTank?.cameraEntity ?? null;
        if (!attackerCam) return;
        // Only opposing units count (never self-damage or same-team)
        const attackerTeam = event.sourceActor?.team ?? attackerCam;
        if (event.victim.relationsData.values.team === attackerTeam) return;
        const meter = this.damageMeters.get(attackerCam);
        if (!meter?.active) return;
        meter.recordDamage({
            amount: event.amount,
            isWeapon: event.isWeapon,
            isSkill: event.isSkill,
            isPoison: event.isPoison,
            weaponIndex: event.weaponIndex,
            meterShotId: event.meterShotId,
            skillSlot: event.skillSlot,
        });
    }

    public override afterCamerasTick(tick: number): void {
        this.pruneDeletedDummies();

        // 1. Broadcast merged per-tick dummy damage popups & changed 5s DPS to all players in the room
        const hits: DamageNumberEvent[] = [];
        const dpsEntries: DummyDpsEntry[] = [];

        for (let i = 0; i < this.removedDummyKeys.length; i++) {
            dpsEntries.push({ entityKey: this.removedDummyKeys[i], dps: -1 });
        }
        this.removedDummyKeys.length = 0;

        for (let i = 0; i < this.dummies.length; i++) {
            const dummy = this.dummies[i];
            const tickDmg = dummy.drainTickDamage();
            if (tickDmg > 0) {
                hits.push({
                    entityKey: dummy.entityKey,
                    amount: tickDmg,
                    x: dummy.positionData.values.x,
                    y: dummy.positionData.values.y,
                });
            }
            const dps = dummy.getRollingDps(tick);
            const dpsTenths = Math.round(dps * 10);
            if (dpsTenths !== dummy.lastBroadcastDpsTenths) {
                dummy.lastBroadcastDpsTenths = dpsTenths;
                dpsEntries.push({ entityKey: dummy.entityKey, dps });
            }
        }

        if (hits.length > 0 || dpsEntries.length > 0) {
            const packet = encodeDamageNumbersPacket(hits, dpsEntries);
            for (const client of this.game.clients) {
                if (client.ws && !client.terminated) {
                    client.send(packet);
                }
            }
        }

        // 2. Sync personal DamageMeter (0x13) at 5 Hz (every 5 ticks) or immediately on dirty state
        const periodicFlush = tick % 5 === 0;
        for (const client of this.game.clients) {
            const cam = client.camera;
            if (!cam || !client.ws || client.terminated) continue;
            const meter = this.damageMeters.get(cam);
            if (!meter) continue;
            if (meter.dirty || (meter.active && periodicFlush)) {
                this.sendClientMeterSnapshot(client, meter, tick);
                meter.dirty = false;
            }
        }
    }

    public override onPlayerTankDied(client: Client, tank: TankBody): void {
        const st = this.getClientState(client);
        st.lastDeathPos = {
            x: tank.positionData.values.x,
            y: tank.positionData.values.y,
        };
        this.syncClientState(client);
    }

    public override onKillAttributed(attribution: KillAttribution): void {
        if (TankBody.isTank(attribution.victim)) {
            const client = attribution.victim.cameraEntity?.getClient();
            if (client) {
                const st = this.getClientState(client);
                st.lastDeathPos = {
                    x: attribution.victim.positionData.values.x,
                    y: attribution.victim.positionData.values.y,
                };
                this.syncClientState(client);
            }
        }
    }

    public override spawnPlayer(tank: TankBody, client: Client): void {
        const st = this.getClientState(client);
        if (st.pendingRespawnPos) {
            const pad = 50;
            tank.positionData.values.x = constrain(
                st.pendingRespawnPos.x,
                this.arenaData.values.leftX + pad,
                this.arenaData.values.rightX - pad
            );
            tank.positionData.values.y = constrain(
                st.pendingRespawnPos.y,
                this.arenaData.values.topY + pad,
                this.arenaData.values.bottomY - pad
            );
            st.pendingRespawnPos = null;
        } else {
            super.spawnPlayer(tank, client);
        }

        // Preserve valid temporary `ct_stats` across respawn; drop if loadout core changed and stats no longer fit caps
        if (st.tempStats && tank.loadout) {
            const check = validateLoadout({ ...tank.loadout, stats: st.tempStats });
            if (check.valid) {
                tank.applyStatTuple(st.tempStats);
                tank.healthData.health = tank.healthData.values.maxHealth;
            } else {
                st.tempStats = null;
            }
        }

        if (st.godMode) tank.setSandboxGodMode(true);
        if (st.noCooldown) tank.setSandboxNoCooldown(true);
        if (client.camera) {
            const meter = this.damageMeters.get(client.camera);
            if (meter?.active) {
                meter.syncLoadout(tank.loadout, this.game.tick, false);
            }
        }
        this.syncClientState(client);
    }

    /**
     * Live hot-swap while alive in Sandbox (counts toward the 5/sec command rate limit).
     * Clears any temporary `ct_stats` override so the newly selected loadout's preset stats apply.
     */
    public hotSwapClientLoadout(client: Client, loadout: CompactLoadout): boolean {
        const camera = client.camera;
        const player = camera?.cameraData.values.player;
        if (!Entity.exists(camera) || !Entity.exists(player) || !TankBody.isTank(player) || player.deletionAnimation) {
            return false;
        }
        if (!this.consumeCommandQuota(client)) {
            return false;
        }

        const st = this.getClientState(client);
        st.tempStats = null;
        client.nextLoadout = loadout;

        const buildRecord = this.game.registerBuild(loadout.core, loadout.weapons);
        client.inputs.cachedFlags &= ~InputFlags.ability;
        player.hotSwapLoadout(loadout, buildRecord.buildId);
        if (st.godMode) player.setSandboxGodMode(true);
        if (st.noCooldown) player.setSandboxNoCooldown(true);
        const meter = this.damageMeters.get(camera);
        if (meter?.active) {
            meter.syncLoadout(loadout, this.game.tick, true);
            this.sendClientMeterSnapshot(client, meter, this.game.tick);
            meter.dirty = false;
        }
        this.syncClientState(client);
        return true;
    }

    /** Toggle Sandbox `ct_god` for `client`. */
    public setClientGodMode(client: Client, enabled: boolean): boolean {
        const st = this.getClientState(client);
        st.godMode = enabled;
        const player = client.camera?.cameraData.values.player;
        if (Entity.exists(player) && TankBody.isTank(player) && !player.deletionAnimation) {
            player.setSandboxGodMode(enabled);
        }
        this.syncClientState(client);
        return st.godMode;
    }

    /** Toggle Sandbox `ct_nocd` for `client`. */
    public setClientNoCooldown(client: Client, enabled: boolean): boolean {
        const st = this.getClientState(client);
        st.noCooldown = enabled;
        const player = client.camera?.cameraData.values.player;
        if (Entity.exists(player) && TankBody.isTank(player) && !player.deletionAnimation) {
            player.setSandboxNoCooldown(enabled);
        }
        this.syncClientState(client);
        return st.noCooldown;
    }

    /** Set validated temporary stats (`ct_stats`) for `client`, applying immediately with proportional HP scaling. */
    public setClientTempStats(client: Client, stats: StatTuple): void {
        const st = this.getClientState(client);
        st.tempStats = [...stats] as StatTuple;
        const player = client.camera?.cameraData.values.player;
        if (Entity.exists(player) && TankBody.isTank(player) && !player.deletionAnimation) {
            player.applyStatTuple(st.tempStats);
        }
        this.syncClientState(client);
    }

    /** Respawn a dead Sandbox player immediately at their last recorded death coordinates with their selected loadout. */
    public respawnClientInPlace(client: Client): { ok: true; x: number; y: number } | { ok: false; reason: string } {
        const camera = client.camera;
        if (!Entity.exists(camera)) return { ok: false, reason: "no_camera" };
        const existing = camera.cameraData.values.player;
        if (Entity.exists(existing)) {
            if (!ObjectEntity.isObject(existing) || !existing.deletionAnimation) {
                return { ok: false, reason: "already_alive" };
            }
            // Finish any brief death fade animation so in-place respawn works immediately from the death screen.
            existing.delete();
            camera.cameraData.player = null;
        }
        const st = this.getClientState(client);
        if (!st.lastDeathPos) return { ok: false, reason: "no_death_pos" };
        if (!client.nextLoadout) return { ok: false, reason: "no_loadout" };

        const targetX = st.lastDeathPos.x;
        const targetY = st.lastDeathPos.y;
        camera.cameraData.flags &= ~CameraFlags.showingDeathStats;
        camera.setScore(0);
        st.pendingRespawnPos = { x: targetX, y: targetY };
        client.queueSavedRespawn(client.lastSpawnName);
        return { ok: true, x: targetX, y: targetY };
    }
}
