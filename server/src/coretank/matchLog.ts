/*
 * Match log (docs/plan/07-delivery.md "对局记录"): one JSONL line per FFA life per 3v3 match and per zone visit, appended to
 * `<MATCH_LOG_DIR>/<UTC date>.jsonl` and kept for 30 days. Players are identified by nickname or anonymous ID, never by IP.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { CATALOG_HASH, type CompactLoadout } from "../../../shared/src";
import { matchLogDir, tps } from "../config";
import { warn } from "../util";
import { Entity } from "../Native/Entity";
import type Client from "../Client";
import type GameServer from "../Game";
import type LivingEntity from "../Entity/Live";
import type TankBody from "../Entity/Tank/TankBody";
import type { CombatActorRef, KillAttribution } from "./damage";

export const MATCH_LOG_VERSION = 3;
/** Files from the last 30 UTC days (today included) are kept. */
export const MATCH_LOG_RETENTION_DAYS = 30;
/** FFA writes a life this long after it ends, so projectiles, poison and traps still in flight are credited to it. */
export const FFA_LIFE_GRACE_TICKS = 10 * tps;

const DAY_MS = 24 * 60 * 60 * 1000;
const LOG_FILE_PATTERN = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;

/** How a life record ended. `deaths` says whether it counted as a death (leaving in combat does). */
export type LifeEnd = "killed" | "left" | "match_end";

export interface LifeRecord {
    power: number;
    core: string;
    /** First 12 hex digits of sha256 over core, weapons (in any order) and talents; the loadout name is ignored. */
    loadoutHash: string;
    weapons: Array<{ kind: string; rarity: number; mount: number | null; aim: number | null }>;
    talents: string[];
    aliveSec: number;
    /** Settled damage to enemy player tanks, per weapon (loadout order) and per skill; `other` is ramming etc. */
    damage: { weapons: number[]; active: number; passive: number; other: number };
    /** Settled damage taken from enemy players. */
    damageTaken: number;
    kills: number;
    assists: number;
    deaths: number;
    /** Successful activations of the active skill (a recast is part of the same use; toggling off is not a use). */
    abilityUses: number;
    end: LifeEnd;
    /** Core of the enemy player credited with the kill, or null. */
    killedBy: string | null;
}

export function computeLoadoutHash(loadout: Pick<CompactLoadout, "core" | "weapons" | "talents">): string {
    const weapons = loadout.weapons
        .map((w) => [w.kind, w.rarity, w.mount ?? null, w.aim ?? null] as const)
        .sort((a, b) => (a.join("|") < b.join("|") ? -1 : a.join("|") > b.join("|") ? 1 : 0));
    const canonical = JSON.stringify({ core: loadout.core, weapons, talents: [...loadout.talents].sort() });
    return createHash("sha256").update(canonical).digest("hex").slice(0, 12);
}

const round1 = (v: number): number => Math.round(v * 10) / 10;

export interface TrackedLife {
    readonly tank: TankBody;
    readonly client: Client;
    readonly name: string;
    /** Mode-specific label captured at spawn (3v3: team side). */
    readonly tag: string;
    readonly loadout: CompactLoadout;
    readonly startTick: number;
    endTick: number;
    end: LifeEnd | null;
    readonly weaponDamage: number[];
    activeDamage: number;
    passiveDamage: number;
    otherDamage: number;
    damageTaken: number;
    kills: number;
    assists: number;
    deaths: number;
    killedBy: string | null;
    abilityUses: number;
}

export interface CombatDamageEvent {
    readonly victim: LivingEntity;
    readonly sourceActor: CombatActorRef | null;
    readonly amount: number;
    readonly isSkill: boolean;
    readonly weaponIndex: number;
    readonly skillSlot: "active" | "passive" | null;
}

/**
 * Tracks every player tank life in one room: damage per weapon and skill, kills, assists, death and skill uses.
 * Lives are keyed by tank object, so damage and kills landing after the shooter died still count for the life
 * that fired them, until the life is flushed.
 */
export class LifeLog {
    private readonly lives = new Map<TankBody, TrackedLife>();

    public constructor(
        private readonly game: GameServer,
        private readonly options: {
            /** Ticks a closed life waits before `onFlush`; `null` keeps it until `flushAll()`. */
            readonly graceTicks: number | null;
            readonly onFlush: (life: TrackedLife, record: LifeRecord) => void;
        }
    ) {}

    public begin(client: Client, tank: TankBody, tag = ""): void {
        const loadout = tank.loadout;
        if (!loadout || this.lives.has(tank)) return;
        this.lives.set(tank, {
            tank,
            client,
            name: tank.nameData.values.name || client.lastSpawnName || "",
            tag,
            loadout,
            startTick: this.game.tick,
            endTick: -1,
            end: null,
            weaponDamage: loadout.weapons.map(() => 0),
            activeDamage: 0,
            passiveDamage: 0,
            otherDamage: 0,
            damageTaken: 0,
            kills: 0,
            assists: 0,
            deaths: 0,
            killedBy: null,
            abilityUses: 0,
        });
    }

    public getLife(tank: TankBody): TrackedLife | null {
        return this.lives.get(tank) ?? null;
    }

    /** Settled damage between opposing players; anything else (shapes, self, allies) is ignored. */
    public recordDamage(event: CombatDamageEvent): void {
        const actor = event.sourceActor;
        if (!actor?.ownerCamera || event.amount <= 0 || !Number.isFinite(event.amount)) return;
        const victim = event.victim as TankBody;
        if (actor.ownerTank === victim || actor.team === victim.relationsData.values.team) return;

        const victimLife = this.lives.get(victim);
        if (!victimLife) return;
        victimLife.damageTaken += event.amount;

        const attackerLife = actor.ownerTank ? this.lives.get(actor.ownerTank) : undefined;
        if (!attackerLife) return;
        if (event.isSkill) {
            if (event.skillSlot === "passive") attackerLife.passiveDamage += event.amount;
            else attackerLife.activeDamage += event.amount;
        } else if (event.weaponIndex >= 0 && event.weaponIndex < attackerLife.weaponDamage.length) {
            attackerLife.weaponDamage[event.weaponIndex] += event.amount;
        } else {
            attackerLife.otherDamage += event.amount;
        }
    }

    /** Kill attribution for a player tank: the victim's death, the killer's kill and the assists. */
    public recordKill(attribution: KillAttribution): void {
        const victim = attribution.victim as TankBody;
        const victimLife = this.lives.get(victim);
        if (!victimLife) return;
        const victimTeam = victim.relationsData.values.team;
        const killer = attribution.killer;
        const killerTank = killer?.ownerTank ?? null;
        const killerLife = killerTank && killerTank !== victim ? this.lives.get(killerTank) : undefined;
        const opposingKiller = Boolean(killer?.ownerCamera) && killerTank !== victim && killer?.team !== victimTeam;

        if (victimLife.deaths === 0) {
            victimLife.deaths = 1;
            victimLife.killedBy = opposingKiller ? (killerLife?.loadout.core ?? killerTank?.coreId ?? null) : null;
        }
        if (killerLife && opposingKiller) killerLife.kills += 1;

        for (let i = 0; i < attribution.assists.length; i++) {
            const assist = attribution.assists[i];
            const assistTank = assist.ownerTank;
            if (!assistTank || assistTank === victim || assistTank === killerTank || assist.team === victimTeam) continue;
            const life = this.lives.get(assistTank);
            if (life && life.client !== killerLife?.client) life.assists += 1;
        }
    }

    /** Close a life; `killed` always counts as a death, `left` only if a kill was attributed when leaving. */
    public end(tank: TankBody, end: LifeEnd): void {
        const life = this.lives.get(tank);
        if (!life || life.end !== null) return;
        life.end = end;
        life.endTick = this.game.tick;
        if (end === "killed") life.deaths = 1;
        life.abilityUses = tank.abilityController.useCount;
    }

    /** Close every open life, e.g. when a 3v3 match ends; a tank already credited as killed stays `killed`. */
    public endAll(end: LifeEnd): void {
        for (const [tank, life] of this.lives) {
            if (life.end === null) this.end(tank, life.deaths > 0 ? "killed" : end);
        }
    }

    /** Close lives whose tank vanished without a death or disconnect hook, and flush lives past the grace period. */
    public tick(nowTick: number): void {
        for (const [tank, life] of this.lives) {
            if (life.end === null) {
                if (!Entity.exists(tank)) this.end(tank, life.deaths > 0 ? "killed" : "left");
                continue;
            }
            const grace = this.options.graceTicks;
            if (grace !== null && nowTick - life.endTick >= grace) this.flush(tank, life);
        }
    }

    /** Flush every closed life now (3v3 match end; FFA room left empty, which stops ticking). */
    public flushAll(): void {
        for (const [tank, life] of this.lives) {
            if (life.end !== null) this.flush(tank, life);
        }
    }

    /** Drop every tracked life without flushing it. */
    public clear(): void {
        this.lives.clear();
    }

    public get size(): number {
        return this.lives.size;
    }

    private flush(tank: TankBody, life: TrackedLife): void {
        this.lives.delete(tank);
        this.options.onFlush(life, LifeLog.toRecord(life));
    }

    public static toRecord(life: TrackedLife): LifeRecord {
        const l = life.loadout;
        return {
            power: life.tank.power,
            core: l.core,
            loadoutHash: computeLoadoutHash(l),
            weapons: l.weapons.map((w) => ({ kind: w.kind, rarity: w.rarity, mount: w.mount ?? null, aim: w.aim ?? null })),
            talents: [...l.talents],
            aliveSec: round1(Math.max(0, life.endTick - life.startTick) / tps),
            damage: {
                weapons: life.weaponDamage.map(round1),
                active: round1(life.activeDamage),
                passive: round1(life.passiveDamage),
                other: round1(life.otherDamage),
            },
            damageTaken: round1(life.damageTaken),
            kills: life.kills,
            assists: life.assists,
            deaths: life.deaths,
            abilityUses: life.abilityUses,
            end: life.end ?? "left",
            killedBy: life.killedBy,
        };
    }
}

/** Fields shared by every line. */
export function matchLogHeader(game: GameServer, mode: string, nowMs: number): Record<string, unknown> {
    return { v: MATCH_LOG_VERSION, at: new Date(nowMs).toISOString(), mode, room: game.roomId || game.name, catalog: CATALOG_HASH };
}

/**
 * Appends JSONL lines to one file per UTC day and deletes files older than the retention window. Writes are
 * asynchronous and queued in order, so the game loop never waits for the disk.
 */
export class MatchLogWriter {
    private chain: Promise<void> = Promise.resolve();
    private prunedDay = "";
    private failed = false;
    public readonly retentionDays: number;
    private readonly clock: () => number;

    public constructor(
        public readonly dir: string,
        options: { retentionDays?: number; now?: () => number } = {}
    ) {
        this.retentionDays = options.retentionDays ?? MATCH_LOG_RETENTION_DAYS;
        this.clock = options.now ?? Date.now;
    }

    public static dayOf(ms: number): string {
        return new Date(ms).toISOString().slice(0, 10);
    }

    public now(): number {
        return this.clock();
    }

    public fileFor(day: string): string {
        return path.join(this.dir, `${day}.jsonl`);
    }

    public append(record: object): void {
        const nowMs = this.clock();
        const day = MatchLogWriter.dayOf(nowMs);
        const line = `${JSON.stringify(record)}\n`;
        const prune = day !== this.prunedDay;
        this.prunedDay = day;
        this.chain = this.chain
            .then(async () => {
                await fs.promises.mkdir(this.dir, { recursive: true });
                if (prune) await this.prune(nowMs);
                await fs.promises.appendFile(this.fileFor(day), line, "utf8");
            })
            .catch((err: unknown) => {
                if (this.failed) return;
                this.failed = true;
                warn(`Match log write to ${this.dir} failed (further errors are not reported):`, err);
            });
    }

    /** Delete `<date>.jsonl` files older than the retention window; returns the deleted file names. */
    public async prune(nowMs: number = this.clock()): Promise<string[]> {
        const oldestKept = MatchLogWriter.dayOf(nowMs - (this.retentionDays - 1) * DAY_MS);
        let names: string[];
        try {
            names = await fs.promises.readdir(this.dir);
        } catch {
            return [];
        }
        const deleted: string[] = [];
        for (const name of names) {
            const m = LOG_FILE_PATTERN.exec(name);
            if (!m || m[1] >= oldestKept) continue;
            await fs.promises.rm(path.join(this.dir, name), { force: true });
            deleted.push(name);
        }
        return deleted;
    }

    /** Resolves once every queued line is on disk. */
    public flush(): Promise<void> {
        return this.chain;
    }
}

let sharedWriter: MatchLogWriter | null | undefined;

/** The process-wide writer, or null when `MATCH_LOG_DIR` is unset (logging off). */
export function getMatchLogWriter(): MatchLogWriter | null {
    if (sharedWriter === undefined) sharedWriter = matchLogDir ? new MatchLogWriter(path.resolve(matchLogDir)) : null;
    return sharedWriter;
}

export function setMatchLogWriterForTest(writer: MatchLogWriter | null): void {
    sharedWriter = writer;
}
