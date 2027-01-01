import type { AbilityRest } from "../coretank/abilities/AbilityController";
import { PASSAGE, type SuperMobEvent } from "../../../shared/src/expedition";
import { firePoints, loadoutFP, powerRating } from "../../../shared/src/loadout/cost";
import { CORE_BY_ID, isBasicCoreId, type CoreId } from "../../../shared/src/catalog/cores";
import { clampCoreTemper } from "../../../shared/src/catalog/temper";
import {
    WARP_BANNER_BY_ID,
    WARP_STANDARD_ALLOY_COST,
    WARP_STANDARD_SELECTOR_THRESHOLD,
    WARP_VOUCHERS_PER_ESSENCE,
    createInitialWarpState,
    isStandard5CoreId,
    settlePulledCore,
    settleWarpBatch,
    type WarpAccountState,
    type WarpBannerId,
    type WarpHistoryEntry,
    type WarpPullCount,
    type WarpPullOutcomeKind,
    type WarpPullResultItem,
} from "../../../shared/src/catalog/warp";
import {
    CASE_DISMANTLE_ALLOY,
    CASE_OPEN_VOUCHER_COST,
    CASE_STATTRAK_RATE,
    CASE_SUPER_RARITY,
    CASE_TRADEUP_INPUT_COUNT,
    WEAPON_CASES,
    WEAPON_CASE_BY_ID,
    clampWear,
    rollCaseWear,
    settleCaseBatch,
    settleCaseTradeUp,
    type CaseDropTier,
    type CaseHistoryEntry,
    type CaseOpenCount,
    type CaseOpenResultItem,
    type WeaponCaseId,
} from "../../../shared/src/catalog/weaponCases";
import { WEAPON_BY_ID, type Rarity, type WeaponId } from "../../../shared/src/catalog/weapons";
import {
    ALLOY_SUB_SCALE,
    SUPER_CONVERT_RARITY,
    advanceXp,
    alloyToNext,
    alloyUpgradesUnlocked,
    craftAllBarrels,
    craftBarrels,
    ECONOMY,
    functionPlaces,
} from "../../../shared/src/catalog/economy";
import { combatLevel, DEFAULT_TANK_LEVEL, isFunctionPiece } from "../../../shared/src/catalog/multipliers";
import { buyTalent, checkTalentSet, removeTalent, talentTreeNode } from "../../../shared/src/catalog/talentTree";
import { AccountError, derive, PasswordChecks } from "./passwords";
import { Squads } from "./squads";
import { parseWorldEvent, sanitizeAnnounceName, type WorldBusEvent } from "./worldEvents";
import { craftRoll, warpRoll } from "../secureRandom";
import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { Account, BestiaryEntry, CoreUnit, CraftSummary, OwnedDraft, Session, SquadMember, WeaponInstance } from "../../../shared/src/account";
import type { CompactLoadout } from "../../../shared/src/loadout/schema";
import { EXPEDITION, parentZone, pool, type BossKind, type Species } from "../../../shared/src/catalog/expedition";
import { CHAPTERS, TEXT_COLLECTION_POINTS } from "../../../shared/src/catalog/story";
import { currentStep, storyPoints, textId, textPoint, textReward, zoneOpen, zoneTextsComplete, type StoryProgress, type StorySteps } from "../../../shared/src/story";
import { checkpointsOf } from "../../../shared/src/zoneMap";
import type { ZoneId } from "../../../shared/src/layeredMap";
import { CodecError, decodeCompactLoadout } from "../../../shared/src/loadout/codec";
import { refillWeapons } from "../../../shared/src/loadout/match";
import { angularDistanceDeg } from "../../../shared/src/loadout/geometry";
import { maxAimDeviationDeg, validateOwned } from "../../../shared/src/loadout/validate";

const migrations = [
    `CREATE TABLE accounts (id TEXT PRIMARY KEY, created INTEGER NOT NULL) STRICT;
     CREATE TABLE access_keys (digest TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES accounts(id)) STRICT;`,
    `CREATE TABLE credentials (
        owner TEXT PRIMARY KEY REFERENCES accounts(id), username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        salt TEXT NOT NULL, hash TEXT NOT NULL
    ) STRICT;`,
    `ALTER TABLE accounts ADD COLUMN alloy INTEGER NOT NULL DEFAULT 0 CHECK (alloy>=0);
     ALTER TABLE accounts ADD COLUMN claimed_day INTEGER;
     CREATE TABLE alloy_ledger (
        owner TEXT NOT NULL REFERENCES accounts(id), reason TEXT NOT NULL, amount INTEGER NOT NULL,
        reference TEXT NOT NULL, time INTEGER NOT NULL
     ) STRICT;
     CREATE INDEX ledger_owner ON alloy_ledger(owner);`,
    `ALTER TABLE accounts ADD COLUMN started INTEGER NOT NULL DEFAULT 0;
     CREATE TABLE core_units (
        owner TEXT NOT NULL REFERENCES accounts(id), id TEXT PRIMARY KEY, core TEXT NOT NULL,
        level INTEGER NOT NULL DEFAULT 1, xp INTEGER NOT NULL DEFAULT 0,
        unspent INTEGER NOT NULL DEFAULT 0, talents TEXT NOT NULL DEFAULT '[]'
     ) STRICT;
     CREATE INDEX units_by_owner ON core_units(owner, core);
     CREATE TABLE barrels (
        owner TEXT NOT NULL REFERENCES accounts(id), kind TEXT NOT NULL,
        rarity INTEGER NOT NULL CHECK (rarity BETWEEN 0 AND 7), count INTEGER NOT NULL CHECK (count>=0),
        PRIMARY KEY (owner, kind, rarity)
     ) STRICT;`,
    `CREATE TABLE loadouts (owner TEXT NOT NULL REFERENCES accounts(id), id TEXT PRIMARY KEY, draft TEXT NOT NULL) STRICT;
     CREATE INDEX loadouts_owner ON loadouts(owner);`,
    `ALTER TABLE core_units ADD COLUMN stats TEXT NOT NULL DEFAULT '[0,0,0,0,0,0,0,0]';`,
    `ALTER TABLE barrels ADD COLUMN pity INTEGER NOT NULL DEFAULT 0 CHECK (pity>=0);`,
    `CREATE TABLE squad_members (
        owner TEXT PRIMARY KEY REFERENCES accounts(id), code TEXT NOT NULL, name TEXT NOT NULL
     ) STRICT;
     CREATE INDEX squad_code ON squad_members(code);`,
    `CREATE TABLE mob_kills (
        owner TEXT NOT NULL REFERENCES accounts(id), kind TEXT NOT NULL,
        rarity INTEGER NOT NULL CHECK (rarity BETWEEN 0 AND 7), count INTEGER NOT NULL CHECK (count > 0),
        PRIMARY KEY (owner, kind, rarity)
     ) STRICT;`,
    `CREATE TABLE craft_totals (
        owner TEXT NOT NULL REFERENCES accounts(id), kind TEXT NOT NULL, rarity INTEGER NOT NULL,
        successes INTEGER NOT NULL, lost INTEGER NOT NULL, PRIMARY KEY(owner,kind,rarity)
     ) STRICT;
     CREATE INDEX ledger_owner_time ON alloy_ledger(owner,time);`,
    `ALTER TABLE accounts ADD COLUMN active_loadout TEXT;`,
    // The newest connection of each account; ids are never used twice.
    `CREATE TABLE logins (
        id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL UNIQUE REFERENCES accounts(id), page TEXT NOT NULL,
        attempt INTEGER NOT NULL
     ) STRICT;`,
    // Squads get a zone and rules of their own (#112). Those from before have none and end here.
    `DROP TABLE squad_members;
     CREATE TABLE squads (
        code TEXT PRIMARY KEY, zone TEXT NOT NULL, open INTEGER NOT NULL, starts INTEGER
     ) STRICT;
     CREATE TABLE squad_members (
        owner TEXT PRIMARY KEY REFERENCES accounts(id), code TEXT NOT NULL REFERENCES squads(code), name TEXT NOT NULL,
        ready INTEGER NOT NULL DEFAULT 0, seen INTEGER NOT NULL, played INTEGER NOT NULL DEFAULT 0
     ) STRICT;
     CREATE INDEX squad_code ON squad_members(code);
     CREATE TABLE squad_kicks (
        code TEXT NOT NULL REFERENCES squads(code) ON DELETE CASCADE, owner TEXT NOT NULL REFERENCES accounts(id),
        PRIMARY KEY (code, owner)
     ) STRICT;`,
    // Nodes of the talent tree. `unspent`, `stats` and `talents` are what was before it, kept for a downgrade
    // (docs/plan/14-part2-delivery.md); all points come back because they follow from the level.
    `ALTER TABLE core_units ADD COLUMN nodes TEXT NOT NULL DEFAULT '[]';`,
    // The checkpoint used last on each map, by its cell (#137)
    `CREATE TABLE checkpoints (
        owner TEXT NOT NULL REFERENCES accounts(id), zone TEXT NOT NULL, cell TEXT NOT NULL, PRIMARY KEY (owner, zone)
     ) STRICT;`,
    // How an account's tank was when it left a zone alive, until it arrives somewhere (#106)
    `CREATE TABLE passages (
        owner TEXT PRIMARY KEY REFERENCES accounts(id), zone TEXT NOT NULL, tank TEXT NOT NULL, left INTEGER NOT NULL
     ) STRICT;`,
    `ALTER TABLE accounts ADD COLUMN shared_level INTEGER NOT NULL DEFAULT 45 CHECK(shared_level >= 45);
     ALTER TABLE accounts ADD COLUMN shared_xp INTEGER NOT NULL DEFAULT 0 CHECK(shared_xp >= 0);`,
    `CREATE TABLE super_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, time INTEGER NOT NULL, payload TEXT NOT NULL
     ) STRICT;`,
    `CREATE TABLE waypoints (
        owner TEXT NOT NULL REFERENCES accounts(id), zone TEXT NOT NULL, cell TEXT NOT NULL, PRIMARY KEY (owner, zone, cell)
     ) STRICT;
     INSERT INTO waypoints SELECT owner, zone, cell FROM checkpoints;`,
    // v20: keep the old cells out of the destination keys until the entire map has moved.
    ["checkpoints", "waypoints"].map(table => `
        CREATE TEMP TABLE shifted AS SELECT owner, zone,
            CASE WHEN zone='fields' THEN substr(cell,1,instr(cell,',')) || (substr(cell,instr(cell,',')+1)+16)
                 ELSE (substr(cell,1,instr(cell,',')-1)+16) || substr(cell,instr(cell,',')) END AS cell
            FROM ${table} WHERE zone IN ('fields','wastes','citadel');
        DELETE FROM ${table} WHERE zone IN ('fields','wastes','citadel');
        INSERT INTO ${table} SELECT * FROM shifted;
        DROP TABLE temp.shifted;`).join("\n") + `
        DELETE FROM passages;
        CREATE TABLE IF NOT EXISTS admissions (
            owner TEXT PRIMARY KEY REFERENCES accounts(id), login INTEGER NOT NULL UNIQUE, service TEXT NOT NULL
        ) STRICT;`,
    `ALTER TABLE squad_members ADD COLUMN current_zone TEXT;
     UPDATE squad_members SET current_zone=(SELECT zone FROM squads WHERE squads.code=squad_members.code) WHERE played>0;`,
    `ALTER TABLE accounts ADD COLUMN story_points INTEGER NOT NULL DEFAULT 0 CHECK(story_points >= 0);
     CREATE TABLE story (
        owner TEXT NOT NULL REFERENCES accounts(id), zone TEXT NOT NULL,
        steps INTEGER NOT NULL DEFAULT 0, kills INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (owner, zone)
     ) STRICT;
     CREATE TABLE story_texts (
        owner TEXT NOT NULL REFERENCES accounts(id), id TEXT NOT NULL, PRIMARY KEY (owner, id)
     ) STRICT;`,
    // v23: Deep Spiral permanent personal best wave and idempotent per-run wave reward claims.
    `CREATE TABLE spiral_progress (
        owner TEXT PRIMARY KEY REFERENCES accounts(id),
        best_wave INTEGER NOT NULL DEFAULT 0 CHECK(best_wave >= 0)
     ) STRICT;
     CREATE TABLE spiral_claims (
        run_id TEXT NOT NULL,
        wave INTEGER NOT NULL CHECK(wave > 0),
        owner TEXT NOT NULL REFERENCES accounts(id),
        claimed_at INTEGER NOT NULL,
        PRIMARY KEY (run_id, wave, owner)
     ) STRICT;
     CREATE INDEX spiral_claims_time ON spiral_claims(claimed_at);`,
    // v24: Exact rational sub-Alloy carry for Legendary=1 absorb curve, plus Super-only Essence resource & ledger.
    `ALTER TABLE accounts ADD COLUMN alloy_sub INTEGER NOT NULL DEFAULT 0 CHECK(alloy_sub >= 0);
     ALTER TABLE accounts ADD COLUMN essence INTEGER NOT NULL DEFAULT 0 CHECK(essence >= 0);
     CREATE TABLE essence_ledger (
        owner TEXT NOT NULL REFERENCES accounts(id), reason TEXT NOT NULL, amount INTEGER NOT NULL,
        reference TEXT NOT NULL, time INTEGER NOT NULL
     ) STRICT;
     CREATE INDEX essence_ledger_owner_time ON essence_ledger(owner, time);`,
    // v25: Single-unit-per-core ownership + Core Tempering (0..6) + HSR-style Warp vouchers, pity state & history.
    `CREATE TEMP TABLE dedup_units AS
     SELECT
        id AS old_id,
        owner,
        core,
        FIRST_VALUE(id) OVER (
            PARTITION BY owner, core
            ORDER BY level DESC, xp DESC, rowid ASC
        ) AS keep_id,
        ROW_NUMBER() OVER (
            PARTITION BY owner, core
            ORDER BY level DESC, xp DESC, rowid ASC
        ) AS rn
     FROM core_units;
     UPDATE loadouts
     SET draft = (
        SELECT replace(loadouts.draft, '"' || d.old_id || '"', '"' || d.keep_id || '"')
        FROM temp.dedup_units d
        WHERE d.owner = loadouts.owner
          AND d.rn > 1
          AND instr(loadouts.draft, '"' || d.old_id || '"') > 0
        LIMIT 1
     )
     WHERE EXISTS (
        SELECT 1 FROM temp.dedup_units d
        WHERE d.owner = loadouts.owner
          AND d.rn > 1
          AND instr(loadouts.draft, '"' || d.old_id || '"') > 0
     );
     UPDATE accounts
     SET alloy = alloy + ${ECONOMY.corePrice} * (
        SELECT count(*) FROM temp.dedup_units d WHERE d.owner = accounts.id AND d.rn > 1
     )
     WHERE EXISTS (
        SELECT 1 FROM temp.dedup_units d WHERE d.owner = accounts.id AND d.rn > 1
     );
     INSERT INTO alloy_ledger (owner, reason, amount, reference, time)
     SELECT owner, 'coreDedup', ${ECONOMY.corePrice}, core || ':' || old_id, unixepoch() * 1000
     FROM temp.dedup_units
     WHERE rn > 1;
     DELETE FROM core_units WHERE id IN (SELECT old_id FROM temp.dedup_units WHERE rn > 1);
     DROP TABLE temp.dedup_units;
     DROP INDEX IF EXISTS units_by_owner;
     ALTER TABLE core_units ADD COLUMN temper INTEGER NOT NULL DEFAULT 0 CHECK(temper BETWEEN 0 AND 6);
     ALTER TABLE core_units ADD COLUMN temper_unlocked INTEGER NOT NULL DEFAULT 0 CHECK(temper_unlocked BETWEEN 0 AND 6);
     CREATE UNIQUE INDEX units_by_owner ON core_units(owner, core);
     ALTER TABLE accounts ADD COLUMN warp_vouchers INTEGER NOT NULL DEFAULT 0 CHECK(warp_vouchers >= 0);
     CREATE TABLE warp_state (
        owner TEXT PRIMARY KEY REFERENCES accounts(id),
        std_pity5 INTEGER NOT NULL DEFAULT 0 CHECK(std_pity5 >= 0),
        std_pity4 INTEGER NOT NULL DEFAULT 0 CHECK(std_pity4 >= 0),
        std_total INTEGER NOT NULL DEFAULT 0 CHECK(std_total >= 0),
        std_selector_used INTEGER NOT NULL DEFAULT 0 CHECK(std_selector_used IN (0, 1)),
        lim_pity5 INTEGER NOT NULL DEFAULT 0 CHECK(lim_pity5 >= 0),
        lim_guaranteed5 INTEGER NOT NULL DEFAULT 0 CHECK(lim_guaranteed5 IN (0, 1)),
        lim_pity4 INTEGER NOT NULL DEFAULT 0 CHECK(lim_pity4 >= 0),
        lim_guaranteed4 INTEGER NOT NULL DEFAULT 0 CHECK(lim_guaranteed4 IN (0, 1)),
        lim_total INTEGER NOT NULL DEFAULT 0 CHECK(lim_total >= 0)
     ) STRICT;
     CREATE TABLE warp_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner TEXT NOT NULL REFERENCES accounts(id),
        banner TEXT NOT NULL,
        stars INTEGER NOT NULL CHECK(stars IN (3, 4, 5)),
        item_type TEXT NOT NULL,
        item_id TEXT NOT NULL,
        rarity INTEGER NOT NULL DEFAULT 0,
        outcome TEXT NOT NULL,
        temper_after INTEGER NOT NULL DEFAULT 0,
        refund_alloy INTEGER NOT NULL DEFAULT 0,
        refund_essence INTEGER NOT NULL DEFAULT 0,
        pity5_after INTEGER NOT NULL DEFAULT 0,
        pity4_after INTEGER NOT NULL DEFAULT 0,
        time INTEGER NOT NULL
     ) STRICT;
     CREATE INDEX warp_history_owner_id ON warp_history(owner, id DESC);`,
    // v26: CS-style Weapon Cases, unique float-bearing weapon instances (StatTrak™ & lock), case pity & history.
    `CREATE TABLE weapon_instances (
        id TEXT PRIMARY KEY,
        owner TEXT NOT NULL REFERENCES accounts(id),
        kind TEXT NOT NULL,
        case_id TEXT NOT NULL,
        rarity INTEGER NOT NULL DEFAULT 7,
        wear REAL NOT NULL,
        stat_trak INTEGER NOT NULL DEFAULT 0 CHECK(stat_trak IN (0, 1)),
        kills INTEGER NOT NULL DEFAULT 0 CHECK(kills >= 0),
        locked INTEGER NOT NULL DEFAULT 0 CHECK(locked IN (0, 1)),
        created INTEGER NOT NULL
     ) STRICT;
     CREATE INDEX weapon_instances_owner ON weapon_instances(owner, wear ASC, created DESC);
     ALTER TABLE warp_state ADD COLUMN case_pity INTEGER NOT NULL DEFAULT 0 CHECK(case_pity >= 0);
     ALTER TABLE warp_state ADD COLUMN case_guaranteed INTEGER NOT NULL DEFAULT 0 CHECK(case_guaranteed IN (0, 1));
     ALTER TABLE warp_state ADD COLUMN case_total INTEGER NOT NULL DEFAULT 0 CHECK(case_total >= 0);
     CREATE TABLE case_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner TEXT NOT NULL REFERENCES accounts(id),
        case_id TEXT NOT NULL,
        source TEXT NOT NULL,
        tier TEXT NOT NULL,
        is_limited INTEGER NOT NULL DEFAULT 0 CHECK(is_limited IN (0, 1)),
        weapon TEXT NOT NULL,
        rarity INTEGER NOT NULL,
        qty INTEGER NOT NULL DEFAULT 1,
        instance_id TEXT NOT NULL DEFAULT '',
        wear REAL NOT NULL DEFAULT -1,
        stat_trak INTEGER NOT NULL DEFAULT 0 CHECK(stat_trak IN (0, 1)),
        pity_after INTEGER NOT NULL DEFAULT 0,
        guaranteed_after INTEGER NOT NULL DEFAULT 0 CHECK(guaranteed_after IN (0, 1)),
        time INTEGER NOT NULL
     ) STRICT;
     CREATE INDEX case_history_owner_id ON case_history(owner, id DESC);`,
    // v27: remap checkpoints and waypoints to the reworked expedition maps (7 surface co-op zones, 35 points).
    `CREATE TEMP TABLE cp_map (zone TEXT NOT NULL, old_cell TEXT NOT NULL, new_cell TEXT NOT NULL, PRIMARY KEY (zone, old_cell));
     INSERT INTO temp.cp_map VALUES
        ('fields','48,66','85,67'),('fields','85,57','131,13'),('fields','9,72','55,76'),('fields','38,100','67,151'),('fields','84,93','164,146'),
        ('wastes','27,50','20,86'),('wastes','46,27','58,47'),('wastes','35,71','36,132'),('wastes','99,22','153,35'),('wastes','91,83','120,161'),
        ('frozensea','84,88','20,156'),('frozensea','102,95','82,160'),('frozensea','45,68','61,108'),('frozensea','80,64','150,146'),('frozensea','66,18','48,25'),
        ('stormheights','24,72','26,19'),('stormheights','12,95','40,150'),('stormheights','23,28','84,19'),('stormheights','41,96','66,90'),('stormheights','55,71','88,134'),
        ('ruins','48,11','64,20'),('ruins','15,46','28,84'),('ruins','80,40','104,52'),('ruins','32,64','34,115'),('ruins','83,71','132,110'),
        ('citadel','64,86','88,159'),('citadel','30,65','26,144'),('citadel','97,66','150,144'),('citadel','43,48','46,90'),('citadel','85,48','130,90'),
        ('firstforge','21,86','47,81'),('firstforge','15,68','17,54'),('firstforge','64,80','62,68'),('firstforge','16,35','22,34'),('firstforge','79,37','74,31');
     CREATE TEMP TABLE cp_fallback (zone TEXT PRIMARY KEY, entrance TEXT NOT NULL, lowest TEXT NOT NULL);
     INSERT INTO temp.cp_fallback VALUES
        ('fields','85,67','113,42'),
        ('wastes','20,86','16,57'),
        ('frozensea','20,156','46,163'),
        ('stormheights','26,19','50,33'),
        ('ruins','64,20','92,19'),
        ('citadel','88,159','88,136'),
        ('firstforge','47,81','62,68');
     CREATE TEMP TABLE migrated_cp AS
        SELECT c.owner, c.zone, COALESCE(m.new_cell, f.entrance) AS cell
        FROM checkpoints c
        JOIN temp.cp_fallback f ON f.zone = c.zone
        LEFT JOIN temp.cp_map m ON m.zone = c.zone AND m.old_cell = c.cell;
     DELETE FROM checkpoints WHERE zone IN (SELECT zone FROM temp.cp_fallback);
     INSERT INTO checkpoints SELECT owner, zone, cell FROM temp.migrated_cp;
     DROP TABLE temp.migrated_cp;
     CREATE TEMP TABLE migrated_wp AS
        SELECT DISTINCT w.owner, w.zone, COALESCE(m.new_cell, f.lowest) AS cell
        FROM waypoints w
        JOIN temp.cp_fallback f ON f.zone = w.zone
        LEFT JOIN temp.cp_map m ON m.zone = w.zone AND m.old_cell = w.cell;
     DELETE FROM waypoints WHERE zone IN (SELECT zone FROM temp.cp_fallback);
     INSERT OR IGNORE INTO waypoints SELECT owner, zone, cell FROM temp.migrated_wp;
     DROP TABLE temp.migrated_wp;
     DROP TABLE temp.cp_fallback;
     DROP TABLE temp.cp_map;
     DELETE FROM passages;`,
];

const unitProgress = `SELECT u.id, u.core, u.temper, u.temper_unlocked, u.owner, u.nodes,
    CASE WHEN u.level = ${DEFAULT_TANK_LEVEL} THEN a.shared_level ELSE u.level END AS level,
    CASE WHEN u.level = ${DEFAULT_TANK_LEVEL} THEN a.shared_xp ELSE u.xp END AS xp,
    a.shared_level, a.shared_xp, a.story_points FROM core_units u JOIN accounts a ON a.id=u.owner`;
/** After this long away a tank starts afresh. */
const PASSAGE_MS = 120000;

function readUnit(row: Record<string, unknown>): CoreUnit {
    const core = row.core as CoreId, level = Number(row.level), talents: string[] = JSON.parse(String(row.nodes));
    const points = Number(row.story_points);
    const rawTemper = clampCoreTemper(Number(row.temper ?? 0));
    const temperUnlocked = clampCoreTemper(Math.max(rawTemper, Number(row.temper_unlocked ?? rawTemper)));
    const temper = clampCoreTemper(Math.min(rawTemper, temperUnlocked));
    return { id: String(row.id), core, level, xp: Number(row.xp), temper, temperUnlocked,
        talents: checkTalentSet(talents, core, level, points) ? [] : talents,
        ...(points && { storyPoints: points }) };
}

export interface StoryCount {
    zone: ZoneId;
    steps: number;
    kills: number;
}

export type AdminGiveItem =
    | { readonly type: "barrel"; readonly kind: WeaponId; readonly rarity: Rarity; readonly count: number }
    | { readonly type: "core"; readonly core: CoreId; readonly count: number }
    | { readonly type: "alloy"; readonly amount: number }
    | { readonly type: "essence"; readonly amount: number };

export interface AdminGiveCoreResult {
    readonly core: CoreId;
    readonly count: number;
    readonly unlocked: boolean;
    readonly temperTo?: number;
    readonly refundAlloy: number;
    readonly refundEssence: number;
}

export interface AdminGiveResult {
    readonly barrels: readonly { readonly kind: WeaponId; readonly rarity: Rarity; readonly count: number }[];
    readonly cores: readonly AdminGiveCoreResult[];
    readonly alloy: number;
    readonly essence: number;
}

/** The state of a tank between two zones, or between two visits of one. */
export interface Passage {
    ticket?: string;
    seam?: { id: string; offset: number; vx: number; vy: number; angle: number };
    checkpoint?: number;
    combatMs?: number;
    homecomingMs?: number;
    dash?: import("../coretank/dash").DashRest;
    /** The zone it left, or none when the player just went away. */
    from?: string;
    /** Portal travel continues a living tank, whose saved design may already have changed. */
    mounted?: Pick<CompactLoadout, "weapons" | "talents"> & { loadout: string; unit: string };
    /** Share of its health. */
    health: number;
    ability: AbilityRest;
}

/** Hydrate authoritative server wear onto weapons matching owned instances; keep regular mounts up to owned barrel count. */
export function ownedWeapons(account: Pick<Account, "barrels" | "weaponInstances">, weapons: CompactLoadout["weapons"]) {
    const remaining = account.barrels.map(b => b.count);
    const instances = new Map<string, WeaponInstance>();
    for (const inst of account.weaponInstances ?? []) instances.set(inst.id, inst);
    const usedInst = new Set<string>();
    const out: CompactLoadout["weapons"] = [];
    for (const w of weapons) {
        if (WEAPON_BY_ID[w.kind]?.exclusive === "case") {
            const inst = w.instanceId ? instances.get(w.instanceId) : undefined;
            if (inst && inst.kind === w.kind && !usedInst.has(inst.id)) {
                usedInst.add(inst.id);
                out.push({ ...w, rarity: inst.rarity, instanceId: inst.id, wear: inst.wear });
            }
            continue;
        }
        const index = account.barrels.findIndex(b => b.kind === w.kind && b.rarity === w.rarity);
        if (index >= 0 && remaining[index]-- > 0) out.push(w);
    }
    return out;
}

function hydrateLoadoutWeapons(
    weapons: CompactLoadout["weapons"],
    instances: readonly WeaponInstance[] | undefined,
): CompactLoadout["weapons"] {
    if (!instances?.length) return weapons;
    const byId = new Map<string, WeaponInstance>();
    for (const inst of instances) byId.set(inst.id, inst);
    return weapons.map((w) => {
        if (!w.instanceId) return w;
        const inst = byId.get(w.instanceId);
        if (!inst || inst.kind !== w.kind) return w;
        return { ...w, rarity: inst.rarity, wear: inst.wear };
    });
}

const DAY = 86400000;
export { AccountError };
const digest = (key: string) => createHash("sha256").update(key).digest("hex");

export class AccountStore {
    readonly squads: Squads;
    private readonly checks: PasswordChecks;
    private readonly db: DatabaseSync;
    private readonly now: () => number;
    private readonly random: (size: number) => Buffer;
    private readonly roll: () => number;
    private readonly warpRng: () => number;
    private readonly pendingWeaponKills = new Map<string, Map<string, number>>();
    private weaponKillFlushWarned = false;

    constructor(
        path: string,
        options: { now?: () => number; random?: (size: number) => Buffer; roll?: () => number; warpRoll?: () => number } = {},
    ) {
        this.now = options.now ?? Date.now;
        this.checks = new PasswordChecks(this.now);
        this.random = options.random ?? randomBytes;
        this.roll = options.roll ?? craftRoll;
        this.warpRng = options.warpRoll ?? warpRoll;
        this.db = new DatabaseSync(path);
        // Under WAL, synchronous=NORMAL survives process crashes; power/OS loss may drop the latest commit without corruption.
        this.db.exec("PRAGMA busy_timeout=1000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON");
        this.transaction(() => {
            const version = Number(this.db.prepare("PRAGMA user_version").get()!.user_version);
            if (version > migrations.length) throw new Error("Unsupported account schema");
            for (let i = version; i < migrations.length; i++) {
                this.db.exec(migrations[i]);
                this.db.exec(`PRAGMA user_version=${i + 1}`);
            }
        });
        this.backfillStoryTextPoints();
        this.squads = new Squads({ db: this.db, now: this.now, transaction: (run, write) => this.transaction(run, write),
            owner: key => this.owner(key), loadout: owner => this.activeLoadout(owner), canEnter: (owner, zone) => this.canEnter(owner, zone) });
    }

    close(): void {
        this.flushWeaponKills();
        this.db.close();
    }

    private transaction<T>(run: () => T, write = true): T {
        const start = performance.now();
        try {
            this.db.exec(write ? "BEGIN IMMEDIATE" : "BEGIN");
            try {
                const result = run();
                this.db.exec("COMMIT");
                return result;
            } catch (error) {
                this.db.exec("ROLLBACK");
                throw error;
            }
        } finally {
            if (performance.now() - start > 10) console.log(`[WARN] Slow account ${write ? "write" : "read"} (>10ms)`);
        }
    }

    private issueKey(id: string): Session {
        const key = this.random(32).toString("base64url");
        this.db.prepare("INSERT INTO access_keys VALUES (?, ?)").run(digest(key), id);
        return { key, account: this.snapshot(id) };
    }

    guest(): Session {
        return this.transaction(() => {
            const id = this.random(16).toString("hex");
            const now = this.now();
            this.db.prepare("INSERT INTO accounts (id, created) VALUES (?, ?)").run(id, now);
            if (process.env.CORETANK_DEMO_STARTER === "1") {
                this.seedDemoStarter(id, now);
            }
            return this.issueKey(id);
        });
    }

    private seedDemoStarter(id: string, now: number): void {
        this.db.prepare("UPDATE accounts SET started=1, warp_vouchers=300 WHERE id=?").run(id);
        const unit = this.addCore(id, "mars");
        for (const [kind, spec] of Object.entries(WEAPON_BY_ID)) {
            if (spec.exclusive) continue;
            this.addBarrels(id, kind, 0, 12);
            this.addBarrels(id, kind, 3, 8);
            this.addBarrels(id, kind, 4, 8);
            this.addBarrels(id, kind, 5, 6);
        }
        this.changeAlloy(id, 3_000_000, "starter", unit, now);
        this.changeEssence(id, 400, "starter", unit, now);
        const loadoutId = this.insertLoadout(id, {
            unit,
            core: "mars",
            name: "Starter",
            weapons: [{ kind: "cannon", rarity: 0, mount: 0, aim: 0 }],
        });
        this.db.prepare("UPDATE accounts SET active_loadout=? WHERE id=?").run(loadoutId, id);
        const steps: StorySteps = {};
        for (const [zone, chapter] of Object.entries(CHAPTERS)) {
            if (chapter) this.writeSteps(id, zone as ZoneId, steps, chapter.steps.length);
        }
        for (const zone of EXPEDITION.enabled) {
            if (EXPEDITION.solo.includes(zone) || parentZone(zone)) continue;
            const first = checkpointsOf(zone)[0];
            if (first) {
                const cell = `${first.col},${first.row}`;
                this.openWaypoint(id, zone, cell);
                this.rememberCheckpoint(id, zone, cell);
            }
        }
    }

    owner(key: string): string {
        const row = this.db.prepare("SELECT owner FROM access_keys WHERE digest=?").get(digest(key));
        if (!row) throw new AccountError("invalidKey");
        return String(row.owner);
    }

    private readWeaponInstances(owner: string): WeaponInstance[] {
        const rows = this.db.prepare(
            `SELECT id, kind, case_id, rarity, wear, stat_trak, kills, locked, created
             FROM weapon_instances WHERE owner=? ORDER BY wear ASC, created DESC`,
        ).all(owner);
        return rows.map((r) => ({
            id: String(r.id),
            kind: String(r.kind) as WeaponId,
            caseId: String(r.case_id) as WeaponCaseId,
            rarity: Number(r.rarity) as Rarity,
            wear: clampWear(Number(r.wear)),
            statTrak: Boolean(r.stat_trak),
            kills: Number(r.kills),
            locked: Boolean(r.locked),
            createdAt: Number(r.created),
        }));
    }

    private inventory(id: string): Pick<Account, "cores" | "barrels" | "weaponInstances"> {
        const cores = this.db.prepare(`${unitProgress} WHERE u.owner=? ORDER BY u.rowid`)
            .all(id).map(readUnit);
        const barrels = this.db.prepare(`SELECT kind, rarity, count, pity FROM barrels
            WHERE owner=? AND count>0 ORDER BY kind, rarity`).all(id);
        const weaponInstances = this.readWeaponInstances(id);
        return { cores, barrels: barrels as unknown as Account["barrels"], weaponInstances };
    }

    private readWarpState(owner: string): WarpAccountState {
        const row = this.db.prepare(`SELECT std_pity5, std_pity4, std_total, std_selector_used,
            lim_pity5, lim_guaranteed5, lim_pity4, lim_guaranteed4, lim_total,
            case_pity, case_guaranteed, case_total
            FROM warp_state WHERE owner=?`).get(owner);
        if (!row) return createInitialWarpState();
        return {
            stdPity5: Number(row.std_pity5),
            stdPity4: Number(row.std_pity4),
            stdTotal: Number(row.std_total),
            stdSelectorUsed: Boolean(row.std_selector_used),
            limPity5: Number(row.lim_pity5),
            limGuaranteed5: Boolean(row.lim_guaranteed5),
            limPity4: Number(row.lim_pity4),
            limGuaranteed4: Boolean(row.lim_guaranteed4),
            limTotal: Number(row.lim_total),
            casePity: Number(row.case_pity ?? 0),
            caseGuaranteed: Boolean(row.case_guaranteed ?? 0),
            caseTotal: Number(row.case_total ?? 0),
        };
    }

    private writeWarpState(owner: string, state: WarpAccountState): void {
        this.db.prepare(`INSERT INTO warp_state (
            owner, std_pity5, std_pity4, std_total, std_selector_used,
            lim_pity5, lim_guaranteed5, lim_pity4, lim_guaranteed4, lim_total,
            case_pity, case_guaranteed, case_total
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(owner) DO UPDATE SET
            std_pity5=excluded.std_pity5,
            std_pity4=excluded.std_pity4,
            std_total=excluded.std_total,
            std_selector_used=excluded.std_selector_used,
            lim_pity5=excluded.lim_pity5,
            lim_guaranteed5=excluded.lim_guaranteed5,
            lim_pity4=excluded.lim_pity4,
            lim_guaranteed4=excluded.lim_guaranteed4,
            lim_total=excluded.lim_total,
            case_pity=excluded.case_pity,
            case_guaranteed=excluded.case_guaranteed,
            case_total=excluded.case_total`).run(
            owner,
            state.stdPity5,
            state.stdPity4,
            state.stdTotal,
            state.stdSelectorUsed ? 1 : 0,
            state.limPity5,
            state.limGuaranteed5 ? 1 : 0,
            state.limPity4,
            state.limGuaranteed4 ? 1 : 0,
            state.limTotal,
            state.casePity ?? 0,
            state.caseGuaranteed ? 1 : 0,
            state.caseTotal ?? 0,
        );
    }

    private changeWarpVouchers(owner: string, amount: number): void {
        const result = this.db.prepare(
            "UPDATE accounts SET warp_vouchers=warp_vouchers+? WHERE id=? AND warp_vouchers+?>=0",
        ).run(amount, owner, amount);
        if (!result.changes) throw new AccountError("funds");
    }

    private snapshot(id: string): Account {
        const user = this.db.prepare("SELECT username FROM credentials WHERE owner=?").get(id);
        const row = this.db.prepare(
            "SELECT started, alloy, alloy_sub, essence, warp_vouchers, claimed_day, active_loadout FROM accounts WHERE id=?",
        ).get(id)!;
        const nextCheckIn = row.claimed_day === null ? null : (Number(row.claimed_day) + 1) * DAY;
        const inventory = this.inventory(id);
        const warp = this.readWarpState(id);
        const loadouts = this.db.prepare("SELECT id,draft FROM loadouts WHERE owner=? ORDER BY rowid").all(id).map(row => {
            const rawDraft: OwnedDraft = JSON.parse(String(row.draft));
            const unit = inventory.cores.find(u => u.id === rawDraft.unit);
            const talents = Array.isArray(rawDraft.talents) ? rawDraft.talents : [...(unit?.talents ?? [])];
            const draft: OwnedDraft & { talents: string[] } = {
                ...rawDraft,
                talents,
                weapons: hydrateLoadoutWeapons(rawDraft.weapons, inventory.weaponInstances),
            };
            const errors = validateOwned(draft, inventory).errors;
            return { ...draft, id: String(row.id), errors, power: unit ? powerRating(unit.level, draft.weapons) : 0 };
        });
        return { id, pvpAlloy:this.pvpToday(id,this.now()), pvpCap:ECONOMY.pvp.dailyCap, started: Boolean(row.started), ...inventory, loadouts,
            activeLoadout: row.active_loadout as string | null,
            alloy: Number(row.alloy), alloySub: Number(row.alloy_sub), essence: Number(row.essence),
            warpVouchers: Number(row.warp_vouchers), warp,
            nextCheckIn: nextCheckIn && nextCheckIn > this.now() ? nextCheckIn : null,
            username: user ? String(user.username) : null };
    }

    /**
     * Records a page's connection as its account's only login and returns the login's id; those with a lower id have to
     * go. A page that only comes back (reconnect, change of mode) gets null when another page has logged in since.
     * `attempt` counts the page's connections: an earlier one that arrives late must not replace its successor.
     */
    newLogin(owner: string, page: string, attempt: number, returning: boolean): number | null {
        return this.transaction(() => {
            const holder = this.db.prepare("SELECT page, attempt FROM logins WHERE owner=?").get(owner);
            if (holder && (holder.page === page ? Number(holder.attempt) > attempt : returning)) return null;
            return this.recordLogin(owner, page, attempt);
        });
    }

    private recordLogin(owner: string, page: string, attempt: number) {
        return Number(this.db.prepare("INSERT OR REPLACE INTO logins (owner,page,attempt) VALUES (?,?,?)")
            .run(owner, page, attempt).lastInsertRowid);
    }

    /** A reservation must leave the original login in place until its socket has closed. */
    checkCrossing(owner: string, page: string, attempt: number, zone: string, ticket: string) {
        const row = this.db.prepare(`SELECT l.id, p.tank FROM logins l JOIN passages p ON p.owner=l.owner
            WHERE l.owner=? AND l.page=? AND l.attempt<? AND p.zone=? AND p.left>?`)
            .get(owner, page, attempt, zone, this.now() - PASSAGE.timeoutMs);
        if (!row) return null;
        let passage: Passage;
        try { passage = JSON.parse(String(row.tank)); }
        catch { return null; }
        const parent = parentZone(zone as ZoneId);
        if (parent && passage.from !== parent) return null;
        if (passage.ticket !== ticket || !ticket.startsWith(`${row.id}:`) || !passage.mounted) return null;
        return this.resolveLoadout(owner, passage.mounted.loadout, passage.mounted).build ? Number(row.id) : null;
    }

    /**
     * One admitted connection across all processes, even while another page is replacing the login. Every process ends older ones
     * within a second, so what an `overdue` newcomer still finds was left behind by a process that is gone.
     */
    admit(owner: string, login: number, service: string, transfer?: { page: string; attempt: number; ticket: string },
          overdue = false): number | null | "waiting" | "locked" | "inside_only" {
        const active = this.db.prepare("SELECT l.id FROM admissions a JOIN logins l ON a.owner=l.owner WHERE a.owner=?").get(owner);
        if (active && !(overdue && active.id === login)) return active.id === login ? "waiting" : null;
        return this.transaction(() => {
            if (!this.db.prepare("SELECT 1 FROM logins WHERE owner=? AND id=?").get(owner, login)) return null;
            const zone = EXPEDITION.enabled.find(id => id === service);
            if (zone) {
                if (!this.canEnterStory(owner, zone)) return "locked" as const;
                if (parentZone(zone) && !this.hasInsidePassage(owner, zone, transfer?.ticket)) return "inside_only" as const;
            }
            if (overdue) this.db.prepare("DELETE FROM admissions WHERE owner=?").run(owner);
            else if (this.db.prepare("SELECT 1 FROM admissions WHERE owner=?").get(owner)) return "waiting" as const;
            if (transfer) {
                const { page, attempt, ticket } = transfer;
                const row = this.db.prepare("SELECT tank FROM passages WHERE owner=? AND zone=?").get(owner, service);
                if (!row) return null;
                let passage: Passage;
                try { passage = JSON.parse(String(row.tank)); }
                catch { return null; }
                const parent = zone ? parentZone(zone) : undefined;
                if (passage.ticket !== ticket || (parent && passage.from !== parent)) return null;
                login = this.recordLogin(owner, page, attempt);
            }
            this.db.prepare("INSERT INTO admissions VALUES (?,?,?)").run(owner, login, service);
            return login;
        });
    }

    release(login: number) {
        this.db.prepare("DELETE FROM admissions WHERE login=?").run(login);
    }

    /** Called only by the replacement process after it has bound the service's port. */
    restartService(service: string) {
        this.db.prepare("DELETE FROM admissions WHERE service=?").run(service);
    }

    /** Logins in any process after the given one, oldest first. */
    loginsSince(id: number) {
        return this.db.prepare("SELECT id, owner FROM logins WHERE id>? ORDER BY id").all(id) as { id: number; owner: string }[];
    }

    latestSuperEvent() {
        return Number(this.db.prepare("SELECT coalesce(max(id),0) AS id FROM super_events").get()!.id);
    }

    recordWorldEvent(event: WorldBusEvent): number {
        return Number(
            this.db.prepare("INSERT INTO super_events(time,payload) VALUES (?,?)")
                .run(this.now(), JSON.stringify(event)).lastInsertRowid
        );
    }

    recordSuperEvent(event: SuperMobEvent): number {
        return this.recordWorldEvent({ type: "super", ...event });
    }

    readWorldEventsSince(id: number): { lastId: number; events: { id: number; event: WorldBusEvent }[] } {
        const cutoff = this.now() - 600000;
        // Avoid taking the writer lock at every poll in every process.
        if (this.db.prepare("SELECT 1 FROM super_events WHERE time < ? LIMIT 1").get(cutoff)) {
            this.db.prepare("DELETE FROM super_events WHERE time < ?").run(cutoff);
        }
        const rows = this.db.prepare("SELECT id,payload FROM super_events WHERE id>? ORDER BY id").all(id);
        let lastId = id;
        const events: { id: number; event: WorldBusEvent }[] = [];
        for (const row of rows) {
            const rowId = Number(row.id);
            if (rowId > lastId) lastId = rowId;
            const parsed = parseWorldEvent(String(row.payload));
            if (parsed) events.push({ id: rowId, event: parsed });
        }
        return { lastId, events };
    }

    superEventsSince(id: number) {
        return this.readWorldEventsSince(id).events.flatMap(({ id: rowId, event }) =>
            event.type === "super" ? [{ id: rowId, event }] : []
        );
    }

    read(key: string): Account {
        return this.transaction(() => {
            const account = this.snapshot(this.owner(key));
            const entries = new Map<Species, BestiaryEntry>();
            const rows = this.db.prepare("SELECT kind, rarity, count FROM mob_kills WHERE owner=?").all(account.id);
            for (const row of rows) {
                const kind = String(row.kind) as Species;
                let entry = entries.get(kind);
                if (!entry) {
                    entry = {kind, total:0, counts:EXPEDITION.hp.map(() => 0)};
                    entries.set(kind, entry);
                }
                entry.counts[Number(row.rarity)] = Number(row.count);
                entry.total += Number(row.count);
                if (entry.total >= EXPEDITION.revealDropsAt) entry.drops = pool(kind) ?? undefined;
            }
            account.bestiary = [...entries.values()];
            try { account.story = this.storyProgress(account.id); }
            catch { account.story = { steps: {}, kills: {}, texts: [] }; }
            account.starts = this.starts(account.id, account.story.steps);
            account.craftTotals = this.readCraftTotals(account.id);
            return account;
        }, false);
    }

    private chapters(owner: string) {
        const steps: StorySteps = {}, kills: StoryProgress["kills"] = {};
        for (const row of this.db.prepare("SELECT zone, steps, kills FROM story WHERE owner=?").all(owner)) {
            const zone = row.zone as ZoneId;
            steps[zone] = Number(row.steps);
            kills[zone] = Number(row.kills);
        }
        return { steps, kills };
    }

    private readTexts(owner: string): string[] {
        return this.db.prepare("SELECT id FROM story_texts WHERE owner=? ORDER BY rowid").all(owner).map(row => String(row.id));
    }

    private storyProgress(owner: string): StoryProgress {
        return { ...this.chapters(owner), texts: this.readTexts(owner) };
    }

    /** Idempotently syncs cached `accounts.story_points` for existing players who already completed a map's Lore texts. */
    private backfillStoryTextPoints(): void {
        const owners = this.db.prepare("SELECT DISTINCT owner FROM story_texts").all().map(row => String(row.owner));
        if (owners.length === 0) return;
        const updates: { owner: string; points: number }[] = [];
        for (const owner of owners) {
            const row = this.db.prepare("SELECT story_points FROM accounts WHERE id=?").get(owner);
            if (!row) continue;
            const expected = storyPoints(this.chapters(owner).steps, this.readTexts(owner));
            if (Number(row.story_points) !== expected) updates.push({ owner, points: expected });
        }
        if (updates.length === 0) return;
        this.transaction(() => {
            const stmt = this.db.prepare("UPDATE accounts SET story_points=? WHERE id=?");
            for (const u of updates) stmt.run(u.points, u.owner);
        });
    }

    private syncStoryPoints(owner: string, steps = this.chapters(owner).steps, texts = this.readTexts(owner)): number {
        const points = storyPoints(steps, texts);
        this.db.prepare("UPDATE accounts SET story_points=? WHERE id=?").run(points, owner);
        return points;
    }

    readStory(owner: string, zone: ZoneId) {
        return this.transaction(() => {
            const { steps, kills, texts } = this.storyProgress(owner);
            const kinds = Object.keys(EXPEDITION.bosses);
            const bosses = this.db.prepare(`SELECT DISTINCT kind FROM mob_kills WHERE owner=? AND kind IN (${kinds.map(() => "?")})`)
                .all(owner, ...kinds).map(row => row.kind as BossKind);
            return { steps, kills: kills[zone] ?? 0, texts: new Set(texts), bosses: new Set(bosses) };
        }, false);
    }

    private writeSteps(owner: string, zone: ZoneId, steps: StorySteps, done: number) {
        steps[zone] = done;
        this.db.prepare(`INSERT INTO story (owner,zone,steps) VALUES (?,?,?)
            ON CONFLICT(owner,zone) DO UPDATE SET steps=excluded.steps, kills=0`).run(owner, zone, done);
        this.syncStoryPoints(owner, steps);
    }

    setStorySteps(owner: string, zone: ZoneId, done: number) {
        const chapter = CHAPTERS[zone];
        if (!chapter || !Number.isInteger(done) || done < 0 || done > chapter.steps.length) throw new AccountError("badRequest");
        return this.transaction(() => {
            const { steps } = this.chapters(owner);
            this.writeSteps(owner, zone, steps, done);
            return steps;
        });
    }

    private storyReward(owner: string, unit: string, reason: "story" | "text", reference: string, reward: { alloy: number; xp: number }) {
        this.changeAlloy(owner, reward.alloy, reason, reference);
        const exists = this.db.prepare("SELECT 1 FROM core_units WHERE id=? AND owner=?").get(unit, owner);
        return exists ? this.award(unit, reward.xp) : 0;
    }

    completeStep(owner: string, unit: string, zone: ZoneId, expected: number) {
        return this.transaction(() => {
            const { steps, kills } = this.chapters(owner), step = currentStep(zone, steps);
            if (!step || (steps[zone] ?? 0) !== expected) {
                return { applied: false, steps, kills: kills[zone] ?? 0, rewarded: false, xp: 0 };
            }
            this.writeSteps(owner, zone, steps, expected + 1);
            // An administrator can rewind a chapter, but cannot claim the same reward again.
            const ref = `${zone}:${expected + 1}`;
            const paid = this.db.prepare("SELECT 1 FROM alloy_ledger WHERE owner=? AND reason='story' AND reference=?").get(owner, ref);
            const xp = paid ? 0 : this.storyReward(owner, unit, "story", ref, step);
            return { applied: true, steps, kills: 0, rewarded: !paid, xp };
        });
    }

    readText(owner: string, unit: string, id: string) {
        const [name, n] = id.split("."), zone = name as ZoneId;
        if (textId(zone, Number(n)) !== id || !textPoint(id)) throw new AccountError("badRequest");
        return this.transaction(() => {
            const rewarded = !!this.db.prepare("INSERT OR IGNORE INTO story_texts VALUES (?,?)").run(owner, id).changes;
            if (!rewarded) return { rewarded: false, xp: 0, points: 0 };
            const xp = this.storyReward(owner, unit, "text", id, textReward(zone));
            const texts = this.readTexts(owner);
            const completedZone = zoneTextsComplete(zone, texts);
            const points = completedZone ? TEXT_COLLECTION_POINTS : 0;
            if (completedZone) this.syncStoryPoints(owner, undefined, texts);
            return { rewarded: true, xp, points };
        });
    }

    /**
     * Saves the kills per account and the XP per core unit that a zone has collected. Each commit waits for the disk, so
     * everyone shares one. Returns the XP each unit took; a unit dismantled in the meantime is missing from it.
     */
    saveRewards(kills: Iterable<readonly [string, ReadonlyMap<Species, number[]>]>, xp: Iterable<readonly [string, number]>,
                story?: ReadonlyMap<string, StoryCount>): Map<string, number> {
        return this.transaction(() => {
            const add = this.db.prepare(`INSERT INTO mob_kills VALUES (?,?,?,?)
                ON CONFLICT(owner,kind,rarity) DO UPDATE SET count=count+excluded.count`);
            for (const [owner, counts] of kills) for (const [kind, byRarity] of counts) {
                byRarity.forEach((n, rarity) => { if (n) add.run(owner, kind, rarity, n); });
            }
            if (story?.size) {
                const save = this.db.prepare("UPDATE story SET kills=max(kills,?) WHERE owner=? AND zone=? AND steps=?");
                for (const [owner, count] of story) save.run(count.kills, owner, count.zone, count.steps);
            }
            const exists = this.db.prepare("SELECT 1 FROM core_units WHERE id=?"), credited = new Map<string, number>();
            for (const [unit, amount] of xp) if (exists.get(unit)) credited.set(unit, this.award(unit, amount));
            return credited;
        });
    }

    /** What squad mates may see of an account. */
    private activeLoadout(owner: string): SquadMember["loadout"] {
        const row = this.db.prepare(`SELECT draft FROM loadouts JOIN accounts ON accounts.id=owner
            WHERE owner=? AND loadouts.id=active_loadout`).get(owner);
        if (!row) return;
        const draft: OwnedDraft = JSON.parse(String(row.draft));
        // Mates ask once a second, so this reads only the unit and the barrels that the loadout uses.
        const unit = this.db.prepare(`${unitProgress} WHERE u.owner=? AND u.id=?`)
            .get(owner, draft.unit);
        const kinds = [...new Set(draft.weapons.map(w => w.kind))];
        const barrels = kinds.length
            ? (this.db.prepare(`SELECT kind, rarity, count FROM barrels WHERE owner=? AND kind IN (${kinds.map(() => "?")})`)
                .all(owner, ...kinds) as unknown as Account["barrels"])
            : [];
        const weaponInstances = draft.weapons.some(w => !!w.instanceId) ? this.readWeaponInstances(owner) : [];
        if (!unit || validateOwned(draft, { cores: [readUnit(unit)], barrels, weaponInstances }).errors.length) return;
        const hydrated = hydrateLoadoutWeapons(draft.weapons, weaponInstances);
        const weapons = hydrated.map(({ kind, rarity, mount, aim, wear }) => ({
            kind, rarity, mount, aim, ...(wear !== undefined ? { wear } : {}),
        }));
        return { core: draft.core, level: Number(unit.level), weapons };
    }

    chooseLoadout(key: string, id: string | null): Account {
        return this.transaction(() => {
            const owner = this.owner(key);
            if (id !== null && !this.db.prepare("SELECT 1 FROM loadouts WHERE owner=? AND id=?").get(owner, id)) throw new AccountError("item");
            this.db.prepare("UPDATE accounts SET active_loadout=? WHERE id=?").run(id, owner);
            return this.snapshot(owner);
        });
    }

    /** The cell of the checkpoint that an account used last in a zone. */
    checkpoint(owner: string, zone: string): string | undefined {
        return this.db.prepare("SELECT cell FROM checkpoints WHERE owner=? AND zone=?").get(owner, zone)?.cell as string | undefined;
    }

    rememberCheckpoint(owner: string, zone: string, cell: string): void {
        this.db.prepare("INSERT INTO checkpoints VALUES (?,?,?) ON CONFLICT DO UPDATE SET cell=excluded.cell").run(owner, zone, cell);
    }

    waypoints(owner: string, zone: string): string[] {
        return this.db.prepare("SELECT cell FROM waypoints WHERE owner=? AND zone=?").all(owner, zone).map(row => String(row.cell));
    }

    private canEnterStory(owner: string, zone: ZoneId): boolean {
        if (zoneOpen(zone)) return true;
        try { return zoneOpen(zone, this.chapters(owner).steps); }
        catch { return false; }
    }

    /** Whether `owner` has a live passage authorizing entry into inside-only `zone`: a crossing from its parent or a recent disconnect here. */
    private hasInsidePassage(owner: string, zone: ZoneId, ticket?: string): boolean {
        const parent = parentZone(zone);
        if (!parent) return true;
        const row = this.db.prepare("SELECT tank, left FROM passages WHERE owner=? AND zone=?").get(owner, zone);
        if (!row) return false;
        const away = Math.max(0, this.now() - Number(row.left));
        let tank: Passage | { homecomingMs?: number; from?: string; ticket?: string };
        try { tank = JSON.parse(String(row.tank)); }
        catch { return false; }
        if (!tank || typeof tank !== "object" || (!("health" in tank) && !("homecomingMs" in tank))) return false;
        if (tank.ticket !== undefined) {
            if (away > PASSAGE.timeoutMs) return false;
            if (tank.from !== parent || !(tank as Passage).mounted) return false;
            return ticket === undefined || tank.ticket === ticket;
        }
        return ticket === undefined && away <= PASSAGE_MS && tank.from === undefined;
    }

    canEnter(owner: string, service: string, ticket?: string): boolean {
        const zone = EXPEDITION.enabled.find(id => id === service);
        if (!zone) return true;
        if (!this.canEnterStory(owner, zone)) return false;
        if (parentZone(zone)) {
            try { return this.hasInsidePassage(owner, zone, ticket); }
            catch { return false; }
        }
        return true;
    }

    private starts(owner: string, steps?: StorySteps): Account["starts"] {
        return Object.fromEntries(Object.entries(this.worldWaypoints(owner, undefined, steps)).map(([zone, open]) => {
            const cell = this.checkpoint(owner, zone);
            if (!open.length || !cell && EXPEDITION.visitFirst.includes(zone)) return [zone, { open: [], last: 0 }];
            const last = cell ? checkpointsOf(zone as ZoneId).findIndex(({ col, row }) => `${col},${row}` === cell) : 0;
            return [zone, { open, last: Math.max(0, last) }];
        }));
    }

    /** The activated checkpoints of the surface co-op zones, but for the one named. Inside-only maps are never travel destinations. */
    worldWaypoints(owner: string, here?: ZoneId, steps?: StorySteps) {
        const cells = this.db.prepare("SELECT zone, cell FROM waypoints WHERE owner=? AND zone<>?").all(owner, here ?? "");
        const world: Partial<Record<ZoneId, number[]>> = {};
        for (const zone of EXPEDITION.enabled) {
            if (zone === here || EXPEDITION.solo.includes(zone) || parentZone(zone)) continue;
            if (!(steps ? zoneOpen(zone, steps) : this.canEnter(owner, zone))) {
                world[zone] = [];
                continue;
            }
            const open = cells.filter(c => c.zone === zone);
            world[zone] = open.length ? checkpointsOf(zone).flatMap(({ col, row }, i) =>
                !i || open.some(c => c.cell === `${col},${row}`) ? [i] : []) : [0];
        }
        return world;
    }

    openWaypoint(owner: string, zone: string, cell: string): boolean {
        return !!this.db.prepare("INSERT OR IGNORE INTO waypoints VALUES (?,?,?)").run(owner, zone, cell).changes;
    }

    activeCheckpoint(owner: string, zone: ZoneId, index: number) {
        if (!EXPEDITION.enabled.includes(zone) || EXPEDITION.solo.includes(zone) || parentZone(zone) || !Number.isInteger(index)) return;
        if (!this.canEnter(owner, zone)) return;
        const point = checkpointsOf(zone)[index];
        if (!point) return;
        const cell = `${point.col},${point.row}`;
        if (index === 0 || this.waypoints(owner, zone).includes(cell)) return cell;
    }

    chooseCheckpoint(key: string, zone: string, index: unknown): Account {
        return this.transaction(() => {
            const owner = this.owner(key), id = EXPEDITION.enabled.find(z => z === zone);
            if (id && parentZone(id)) throw new AccountError("insideOnly");
            if (id && !this.canEnter(owner, id)) throw new AccountError("firstforgeLocked");
            if (id && EXPEDITION.visitFirst.includes(id) && !this.checkpoint(owner, id)) throw new AccountError("badRequest");
            const cell = id && typeof index === "number" && this.activeCheckpoint(owner, id, index);
            if (!cell) throw new AccountError("badRequest");
            this.rememberCheckpoint(owner, zone, cell);
            return { ...this.snapshot(owner), starts: this.starts(owner) };
        });
    }

    /** A dead player carries only the account's Homecoming cooldown. */
    leave(owner: string, zone: string, tank: Passage | { homecomingMs: number }): void {
        this.db.prepare("INSERT INTO passages VALUES (?,?,?,?) ON CONFLICT DO UPDATE SET zone=excluded.zone, tank=excluded.tank, left=excluded.left")
            .run(owner, zone, JSON.stringify(tank), this.now());
    }

    cancelPassage(owner: string, ticket: string) {
        this.transaction(() => {
            const row = this.db.prepare("SELECT tank FROM passages WHERE owner=?").get(owner);
            if (row && JSON.parse(String(row.tank)).ticket === ticket) this.db.prepare("DELETE FROM passages WHERE owner=?").run(owner);
        });
    }

    /** Consume the passage only if this spawn can proceed. A rejected selection may be retried on a new connection. */
    arrive(owner: string, zone: ZoneId, id: string) {
        return this.transaction(() => {
            if (!this.canEnterStory(owner, zone)) return null;
            const parent = parentZone(zone);
            const row = this.db.prepare("SELECT zone, tank, left FROM passages WHERE owner=?").get(owner);
            let passage: (Passage & { away: number }) | undefined;
            let homecomingMs = 0;
            let insideAuthorized = !parent;
            if (row) {
                const away = Math.max(0, this.now() - Number(row.left));
                if (away <= PASSAGE_MS) {
                    let tank: (Passage | { homecomingMs?: number; from?: string }) | null = null;
                    try { tank = JSON.parse(String(row.tank)); }
                    catch { tank = null; }
                    if (tank && typeof tank === "object" && ("health" in tank || "homecomingMs" in tank)) {
                        homecomingMs = Math.max(0, (tank.homecomingMs ?? 0) - away);
                        if ("health" in tank) passage = { ...tank, away, from: row.zone === zone ? tank.from : undefined };
                        if (parent && row.zone === zone) {
                            const hasTicket = "ticket" in tank && tank.ticket !== undefined;
                            insideAuthorized = hasTicket
                                ? away <= PASSAGE.timeoutMs && tank.from === parent && Boolean((tank as Passage).mounted)
                                : tank.from === undefined;
                        }
                    }
                }
            }
            if (!insideAuthorized) return null;
            const result = this.buildFor(this.snapshot(owner), id, passage?.from ? passage.mounted : undefined);
            // A border arrival need not touch a checkpoint. Preserve the last choice on return visits.
            if (result.build && EXPEDITION.visitFirst.includes(zone)) {
                const { col, row } = checkpointsOf(zone)[0];
                this.db.prepare("INSERT OR IGNORE INTO checkpoints VALUES (?,?,?)").run(owner, zone, `${col},${row}`);
            }
            if (row && (result.build || !passage && !homecomingMs && !parent)) this.db.prepare("DELETE FROM passages WHERE owner=?").run(owner);
            return { ...result, passage, homecomingMs };
        });
    }

    /** Zones poll every second. Only the fielded loadout needs to be read alongside inventory. */
    authenticatedSnapshot(owner: string, loadoutId?: string) {
        return this.transaction(() => {
            const row = loadoutId === undefined ? undefined : this.db.prepare(
                "SELECT draft FROM loadouts WHERE owner=? AND id=?",
            ).get(owner, loadoutId);
            const loadout: OwnedDraft | undefined = row ? JSON.parse(String(row.draft)) : undefined;
            return { ...this.inventory(owner), loadout };
        }, false);
    }

    /** Called with the account authenticated during Init, including on automatic respawn. */
    resolveLoadout(owner: string, id: string, mounted?: Passage["mounted"], isPvp = false) {
        return this.transaction(() => this.buildFor(this.snapshot(owner), id, mounted, isPvp), false);
    }

    private buildFor(account: Account, id: string, mounted?: Passage["mounted"], isPvp = false) {
        const saved = account.loadouts.find(l => l.id === id);
        const carried = mounted?.loadout === id ? account.cores.find(u => u.id === mounted.unit) : undefined;
        // The saved design can itself be missing a barrel consumed during the crossing.
        if (saved && carried && mounted) {
            const weapons = ownedWeapons(account, mounted.weapons);
            return { build: { name: saved.name, core: carried.core, weapons, power: powerRating(carried.level, weapons),
                ownedId: id, unitId: carried.id,
                level: combatLevel(carried.level), temper: carried.temper ?? 0, talents: mounted.talents } };
        }
        const unit = account.cores.find(u => u.id === saved?.unit);
        const errors = saved ? (isPvp ? validateOwned(saved, account, true).errors : saved.errors) : [];
        if (!saved || errors.length || !unit) {
            const firstErr = errors[0] as (typeof errors)[number] | undefined;
            return { error: firstErr ?? { code: "INVALID_LOADOUT_SHAPE" as const, params: {} } };
        }
        const { name, core, power, talents } = saved;
        const weapons = hydrateLoadoutWeapons(saved.weapons, account.weaponInstances);
        return { build: { name, core, weapons, power, ownedId: id, unitId: unit.id,
            level: combatLevel(unit.level), temper: unit.temper ?? 0, talents } };
    }

    private async newPassword(password: string) {
        if ([...password].length < 8) throw new AccountError("shortPassword");
        const salt = this.random(16).toString("hex");
        const hash = (await derive(password, salt)).toString("hex");
        return { salt, hash };
    }

    async bind(key: string, username: string, password: string): Promise<Account> {
        if (!/^[a-zA-Z0-9_\p{Script=Han}]{3,20}$/u.test(username)) throw new AccountError("badName");
        const account = this.read(key);
        if (account.username) throw new AccountError("bound");
        const { salt, hash } = await this.newPassword(password);
        return this.transaction(() => {
            const id = this.owner(key);
            const result = this.db.prepare("INSERT OR IGNORE INTO credentials VALUES (?,?,?,?)").run(id, username, salt, hash);
            if (!result.changes) throw new AccountError(this.snapshot(id).username ? "bound" : "taken");
            return this.snapshot(id);
        });
    }

    async login(username: string, password: string, ip: string): Promise<Session> {
        const row = this.transaction(() => this.db.prepare("SELECT * FROM credentials WHERE username=?").get(username), false);
        await this.checks.verify(ip, password, row?.salt as string, row?.hash as string);
        return this.transaction(() => {
            if (!row || !this.db.prepare("SELECT 1 FROM credentials WHERE owner=? AND hash=?").get(row.owner, row.hash)) {
                throw new AccountError("credentials");
            }
            return this.issueKey(String(row.owner));
        });
    }

    async password(key: string, previous: string, password: string, ip: string): Promise<Account> {
        const row = this.transaction(() => this.db.prepare("SELECT * FROM credentials WHERE owner=?").get(this.owner(key)), false);
        await this.checks.verify(ip, previous, row?.salt as string, row?.hash as string);
        const { salt, hash } = await this.newPassword(password);
        return this.transaction(() => {
            const id = this.owner(key);
            if (!row || !this.db.prepare("UPDATE credentials SET salt=?, hash=? WHERE owner=? AND hash=?")
                .run(salt, hash, id, row.hash).changes) throw new AccountError("credentials");
            return this.snapshot(id);
        });
    }

    private changeAlloy(id: string, amount: number, reason: string, reference: string, time = this.now()): void {
        const result = this.db.prepare("UPDATE accounts SET alloy=alloy+? WHERE id=? AND alloy+?>=0").run(amount, id, amount);
        if (!result.changes) throw new AccountError("funds");
        this.db.prepare("INSERT INTO alloy_ledger VALUES (?,?,?,?,?)").run(id, reason, amount, reference, time);
    }

    private pvpToday(owner: string, now: number) {
        const start = Math.floor(now/DAY)*DAY;
        return Number(this.db.prepare(`SELECT coalesce(sum(amount),0) AS earned FROM alloy_ledger
            WHERE owner=? AND reason IN ('ffaKill','teamWin') AND time>=? AND time<?`).get(owner,start,start+DAY)!.earned);
    }

    pvpReward(owner: string, event: {victim:string; power:number; opponent:number}) {
        return this.transaction(() => {
            const now = this.now(), rule = ECONOMY.pvp;
            const today = this.pvpToday(owner,now);
            if (today >= rule.dailyCap) return null;
            if (event.victim === owner || !(event.power > 0 && event.opponent > 0)) return null;
            // Keep the existing ledger reason and cooldown across releases.
            if (this.db.prepare(`SELECT 1 FROM alloy_ledger WHERE owner=? AND reason='ffaKill'
                AND reference=? AND time>? LIMIT 1`).get(owner,event.victim,now-rule.repeatMinutes*60000)) return null;
            const base = Math.round(rule.kill * Math.max(rule.minFactor,Math.min(rule.maxFactor,event.opponent/event.power)));
            const amount = Math.min(base,rule.dailyCap-today);
            this.changeAlloy(owner, amount, "ffaKill", event.victim, now);
            return {amount,pvpAlloy:today+amount,pvpCap:rule.dailyCap};
        });
    }

    ledger(key: string) {
        return this.transaction(() => this.db.prepare(
            "SELECT reason, amount, reference, time FROM alloy_ledger WHERE owner=? ORDER BY rowid"
        ).all(this.owner(key)), false);
    }

    /** Snapshot across processes: the HTTP service owns crafts and Alloy, the zone owns visits. */
    visitEconomy(owner: string, since = 0) {
        return this.transaction(() => {
            const cursor = Number(this.db.prepare("SELECT coalesce(max(rowid),0) AS n FROM alloy_ledger").get()!.n);
            const crafts: Record<string,{successes:number;lost:number}> = {};
            for (const row of this.db.prepare("SELECT * FROM craft_totals WHERE owner=?").all(owner)) {
                crafts[`${row.kind}:${row.rarity}`] = {successes:Number(row.successes),lost:Number(row.lost)};
            }
            const absorbed: Record<string,number> = {};
            const alloy = {income:0,spent:0};
            if (since) for (const row of this.db.prepare("SELECT amount,reason,reference FROM alloy_ledger WHERE owner=? AND rowid>?").all(owner,since)) {
                const value = Number(row.amount);
                if (value > 0) alloy.income += value;
                else alloy.spent -= value;
                if (row.reason === "absorb") {
                    const [kind,rarity,count] = String(row.reference).split(":");
                    const key = `${kind}:${rarity}`;
                    absorbed[key] = (absorbed[key] ?? 0) + Number(count);
                }
            }
            return {cursor,crafts,absorbed,alloy};
        },false);
    }

    private award(unit: string, amount: unknown, owner?: string): number {
        const row = this.db.prepare(`${unitProgress} WHERE u.id=?`).get(unit);
        if (!row || (owner && row.owner !== owner)) throw new AccountError("item");
        if (owner && !alloyUpgradesUnlocked(this.inventory(owner).cores)) throw new AccountError("upgradeLocked");
        const start = { level: Number(row.level), xp: Number(row.xp) };
        const shared = { level: Number(row.shared_level), xp: Number(row.shared_xp) };
        const cost = owner && amount === "next" ? alloyToNext(start) : amount;
        if (typeof cost !== "number" || !Number.isSafeInteger(cost) || cost <= 0) throw new AccountError("item");
        if (owner) this.changeAlloy(owner, -cost, "upgrade", unit);
        const credited = owner ? cost * ECONOMY.xpPerAlloy : cost;
        const { level, xp } = advanceXp(start, credited, shared);
        if (level < DEFAULT_TANK_LEVEL) {
            this.db.prepare("UPDATE core_units SET level=?, xp=? WHERE id=?").run(level, xp, unit);
        } else {
            if (start.level < DEFAULT_TANK_LEVEL) this.db.prepare("UPDATE core_units SET level=?, xp=0 WHERE id=?")
                .run(DEFAULT_TANK_LEVEL, unit);
            this.db.prepare("UPDATE accounts SET shared_level=?, shared_xp=? WHERE id=?").run(level, xp, row.owner);
        }
        return credited;
    }

    grantXp(unit: string, xp: number): number {
        return this.transaction(() => this.award(unit, xp));
    }

    private checkLiveTalentConstraints(
        draft: OwnedDraft,
        unit: CoreUnit,
        next: readonly string[],
    ): void {
        const used = loadoutFP(draft.weapons);
        const funcs = draft.weapons.filter(w => isFunctionPiece(w.kind)).length;
        if (used > firePoints(CORE_BY_ID[unit.core], unit.level, next, used, unit.temper ?? 0).fpLimit || funcs > functionPlaces(unit.level, next)) {
            throw new AccountError("overloadRequired");
        }
        const maxAim = maxAimDeviationDeg(next);
        for (const w of draft.weapons) {
            if (w.mount !== undefined && w.aim !== undefined && angularDistanceDeg(w.mount, w.aim) > maxAim) {
                throw new AccountError("aimRequired");
            }
        }
    }

    /**
     * Changes the talents of a saved loadout (when `loadoutId` is given) or a core unit's default talents.
     * `value` is a node for "buy" (with everything it requires) and "remove" (with everything that depends on it),
     * JSON array for "set", and nothing for "reset".
     */
    talents(key: string, id: string, action: string, value: string, inUse?: string, loadoutId?: string): Account {
        return this.transaction(() => {
            const owner = this.owner(key);
            const unit = this.inventory(owner).cores.find(u => u.id === id);
            if (!unit) throw new AccountError("item");
            const { core, level } = unit;

            const computeNext = (base: string[]): string[] => {
                let next: string[] | null = null;
                if (action === "buy") next = buyTalent(base, value, core, level, unit.storyPoints);
                else if (action === "remove") next = removeTalent(base, value);
                else if (action === "reset") next = [];
                else if (action === "set") {
                    try {
                        const parsed = JSON.parse(value);
                        if (
                            Array.isArray(parsed) &&
                            parsed.every((x): x is string => typeof x === "string") &&
                            !checkTalentSet(parsed, core, level, unit.storyPoints)
                        ) {
                            next = [...new Set(parsed)];
                        }
                    } catch {
                        next = null;
                    }
                }
                if (!next) throw new AccountError("points");
                return next;
            };

            if (loadoutId !== undefined) {
                const row = this.db.prepare("SELECT draft FROM loadouts WHERE owner=? AND id=?").get(owner, loadoutId);
                if (!row) throw new AccountError("item");
                const draft: OwnedDraft = JSON.parse(String(row.draft));
                if (draft.unit !== id || draft.core !== core) throw new AccountError("item");
                const base = Array.isArray(draft.talents) ? draft.talents : unit.talents;
                const next = computeNext(base);
                if (inUse === loadoutId && action !== "buy") {
                    this.checkLiveTalentConstraints(draft, unit, next);
                }
                const updated: OwnedDraft = { ...draft, talents: next };
                this.db.prepare("UPDATE loadouts SET draft=? WHERE owner=? AND id=?").run(JSON.stringify(updated), owner, loadoutId);
                return this.snapshot(owner);
            }

            const prevKey = JSON.stringify(unit.talents);
            const next = computeNext(unit.talents);
            if (inUse && action !== "buy") {
                const row = this.db.prepare("SELECT draft FROM loadouts WHERE owner=? AND id=?").get(owner, inUse);
                if (!row) throw new AccountError("item");
                const draft: OwnedDraft = JSON.parse(String(row.draft));
                if (draft.unit === id) {
                    this.checkLiveTalentConstraints(draft, unit, next);
                }
            }
            this.db.prepare("UPDATE core_units SET nodes=? WHERE id=?").run(JSON.stringify(next), id);
            // Keep any legacy/non-diverged loadouts on this unit synced while leaving customized per-loadout trees intact.
            const rows = this.db.prepare("SELECT id, draft FROM loadouts WHERE owner=?").all(owner);
            const updateLoadout = this.db.prepare("UPDATE loadouts SET draft=? WHERE owner=? AND id=?");
            for (const row of rows) {
                const draft: OwnedDraft = JSON.parse(String(row.draft));
                if (draft.unit !== id || draft.core !== core) continue;
                if (draft.talents !== undefined && JSON.stringify(draft.talents) !== prevKey) continue;
                if (draft.talents !== undefined) {
                    updateLoadout.run(JSON.stringify({ ...draft, talents: next }), owner, String(row.id));
                }
            }
            return this.snapshot(owner);
        });
    }

    upgrade(key: string, unit: string, alloy: unknown): Account {
        return this.transaction(() => {
            const owner = this.owner(key);
            this.award(unit, alloy, owner);
            return this.snapshot(owner);
        });
    }

    checkIn(key: string): Account {
        return this.transaction(() => {
            const id = this.owner(key);
            const now = this.now(), day = Math.floor(now / DAY);
            const claim = this.db.prepare(`UPDATE accounts SET claimed_day=? WHERE id=?
                AND (claimed_day IS NULL OR claimed_day<?)`).run(day, id, day);
            if (!claim.changes) throw new AccountError("claimed");
            this.changeAlloy(id, ECONOMY.dailyAlloy, "checkIn", String(day), now);
            return this.snapshot(id);
        });
    }

    private addCore(id: string, core: string): string {
        if (!Object.prototype.hasOwnProperty.call(CORE_BY_ID, core)) throw new AccountError("item");
        const existing = this.db.prepare("SELECT count(*) AS n FROM core_units WHERE owner=? AND core=?").get(id, core)!;
        if (Number(existing.n) >= ECONOMY.maxUnits) throw new AccountError("limit");
        const unit = this.random(16).toString("hex");
        this.db.prepare("INSERT INTO core_units (owner,id,core) VALUES (?,?,?)").run(id, unit, core);
        return unit;
    }

    /** Adds every item or none of them. */
    pickup(items: readonly { owner: string; kind: string; rarity: number }[]): void {
        this.transaction(() => { for (const { owner, kind, rarity } of items) this.addBarrels(owner, kind, rarity, 1); });
    }

    /** Atomically grants barrels (creating instances for case-limited weapons), cores, Alloy, or Essence. */
    give(owner: string, items: readonly AdminGiveItem[], reference = ""): AdminGiveResult {
        if (!owner || !items.length) throw new AccountError("badRequest");
        return this.transaction(() => {
            const acctRow = this.db.prepare("SELECT alloy, essence FROM accounts WHERE id=?").get(owner);
            if (!acctRow) throw new AccountError("item");
            let runningAlloy = Number(acctRow.alloy);
            let runningEssence = Number(acctRow.essence);
            const now = this.now();

            let ownedTemperByCore: Map<CoreId, number> | null = null;
            const readOwnedCores = () => {
                if (ownedTemperByCore) return ownedTemperByCore;
                ownedTemperByCore = new Map<CoreId, number>();
                for (const row of this.db.prepare("SELECT core, temper, temper_unlocked FROM core_units WHERE owner=?").all(owner)) {
                    ownedTemperByCore.set(
                        String(row.core) as CoreId,
                        clampCoreTemper(Math.max(Number(row.temper ?? 0), Number(row.temper_unlocked ?? 0))),
                    );
                }
                return ownedTemperByCore;
            };

            const barrelMap = new Map<string, { kind: WeaponId; rarity: Rarity; count: number }>();
            const coreMap = new Map<CoreId, {
                core: CoreId;
                count: number;
                unlocked: boolean;
                temperTo?: number;
                refundAlloy: number;
                refundEssence: number;
            }>();
            let totalAlloy = 0;
            let totalEssence = 0;

            for (const item of items) {
                if (item.type === "barrel") {
                    if (
                        !Object.prototype.hasOwnProperty.call(WEAPON_BY_ID, item.kind) ||
                        !Number.isInteger(item.rarity) || item.rarity < 0 || item.rarity > 7 ||
                        !Number.isSafeInteger(item.count) || item.count <= 0
                    ) {
                        throw new AccountError("item");
                    }
                    const spec = WEAPON_BY_ID[item.kind];
                    if (spec.exclusive === "case") {
                        if (item.rarity !== CASE_SUPER_RARITY) throw new AccountError("badRequest");
                        const caseDef = WEAPON_CASES.find((c) => (c.featuredWeapons as readonly string[]).includes(item.kind));
                        if (!caseDef) throw new AccountError("item");
                        for (let i = 0; i < item.count; i++) {
                            const wear = rollCaseWear(this.warpRng);
                            const statTrak = this.warpRng() < CASE_STATTRAK_RATE;
                            this.insertWeaponInstance(owner, item.kind, caseDef.id, wear, statTrak, now);
                        }
                    } else {
                        this.addBarrels(owner, item.kind, item.rarity, item.count);
                    }
                    const key = `${item.kind}:${item.rarity}`;
                    const prev = barrelMap.get(key);
                    if (prev) prev.count += item.count;
                    else barrelMap.set(key, { kind: item.kind, rarity: item.rarity, count: item.count });
                } else if (item.type === "core") {
                    if (
                        !Object.prototype.hasOwnProperty.call(CORE_BY_ID, item.core) ||
                        !Number.isSafeInteger(item.count) || item.count <= 0
                    ) {
                        throw new AccountError("item");
                    }
                    const owned = readOwnedCores();
                    let summary = coreMap.get(item.core);
                    if (!summary) {
                        summary = {
                            core: item.core,
                            count: 0,
                            unlocked: false,
                            refundAlloy: 0,
                            refundEssence: 0,
                        };
                        coreMap.set(item.core, summary);
                    }
                    for (let i = 0; i < item.count; i++) {
                        const settled = settlePulledCore(item.core, owned);
                        if (settled.refundAlloy > 0 && !Number.isSafeInteger(runningAlloy + settled.refundAlloy)) {
                            throw new AccountError("limit");
                        }
                        if (settled.refundEssence > 0 && !Number.isSafeInteger(runningEssence + settled.refundEssence)) {
                            throw new AccountError("limit");
                        }
                        this.applyCoreWarpOutcome(
                            owner,
                            "give",
                            item.core,
                            settled.outcome,
                            settled.temperAfter,
                            settled.refundAlloy || undefined,
                            settled.refundEssence || undefined,
                            now,
                            "giveOverflow",
                        );
                        runningAlloy += settled.refundAlloy;
                        runningEssence += settled.refundEssence;
                        summary.count += 1;
                        if (settled.outcome === "unlock") summary.unlocked = true;
                        else if (settled.outcome === "temper") summary.temperTo = settled.temperAfter;
                        else {
                            summary.refundAlloy += settled.refundAlloy;
                            summary.refundEssence += settled.refundEssence;
                        }
                    }
                } else if (item.type === "alloy") {
                    if (!Number.isSafeInteger(item.amount) || item.amount <= 0) throw new AccountError("badRequest");
                    if (!Number.isSafeInteger(runningAlloy + item.amount)) throw new AccountError("limit");
                    this.changeAlloy(owner, item.amount, "give", reference, now);
                    runningAlloy += item.amount;
                    totalAlloy += item.amount;
                } else if (item.type === "essence") {
                    if (!Number.isSafeInteger(item.amount) || item.amount <= 0) throw new AccountError("badRequest");
                    if (!Number.isSafeInteger(runningEssence + item.amount)) throw new AccountError("limit");
                    this.changeEssence(owner, item.amount, "give", reference, now);
                    runningEssence += item.amount;
                    totalEssence += item.amount;
                } else {
                    throw new AccountError("badRequest");
                }
            }

            return {
                barrels: [...barrelMap.values()],
                cores: [...coreMap.values()],
                alloy: totalAlloy,
                essence: totalEssence,
            };
        });
    }

    /** Highest Spiral wave cleared permanently by this account (0 if none). */
    spiralBest(owner: string): number {
        return this.transaction(() => {
            const row = this.db.prepare("SELECT best_wave FROM spiral_progress WHERE owner=?").get(owner);
            return row ? Number(row.best_wave) : 0;
        }, false);
    }

    /** Whether this account has completed Chapter 1 (all 5 steps in Fields) to unlock Deep Spiral. */
    spiralUnlocked(owner: string): boolean {
        return this.transaction(() => {
            const need = CHAPTERS.fields?.steps.length ?? 5;
            const row = this.db.prepare("SELECT steps FROM story WHERE owner=? AND zone='fields'").get(owner);
            return (row ? Number(row.steps) : 0) >= need;
        }, false);
    }

    /** Batch-read Spiral unlock status and best cleared wave for a party in one read transaction. */
    spiralProfiles(owners: readonly string[]): Map<string, { unlocked: boolean; best: number }> {
        const unique = [...new Set(owners.filter(Boolean))];
        const out = new Map<string, { unlocked: boolean; best: number }>();
        if (!unique.length) return out;
        return this.transaction(() => {
            const need = CHAPTERS.fields?.steps.length ?? 5;
            const marks = unique.map(() => "?").join(",");
            const stepsByOwner = new Map<string, number>();
            for (const row of this.db.prepare(`SELECT owner, steps FROM story WHERE zone='fields' AND owner IN (${marks})`).all(...unique)) {
                stepsByOwner.set(String(row.owner), Number(row.steps));
            }
            const bestByOwner = new Map<string, number>();
            for (const row of this.db.prepare(`SELECT owner, best_wave FROM spiral_progress WHERE owner IN (${marks})`).all(...unique)) {
                bestByOwner.set(String(row.owner), Number(row.best_wave));
            }
            for (const owner of unique) {
                out.set(owner, {
                    unlocked: (stepsByOwner.get(owner) ?? 0) >= need,
                    best: bestByOwner.get(owner) ?? 0,
                });
            }
            return out;
        }, false);
    }

    /** Owners that already have a committed wave-clear claim for `(runId, wave)`. */
    spiralWaveClaimedOwners(runId: string, wave: number): Set<string> {
        const out = new Set<string>();
        if (!runId || !Number.isSafeInteger(wave) || wave <= 0) return out;
        return this.transaction(() => {
            for (const row of this.db.prepare("SELECT owner FROM spiral_claims WHERE run_id=? AND wave=?").all(runId, wave)) {
                out.add(String(row.owner));
            }
            return out;
        }, false);
    }

    /**
     * Atomically and idempotently settles a cleared Spiral wave for all participating accounts.
     * Each `(runId, wave, owner)` tuple can be credited at most once; retries never duplicate barrels.
     */
    recordSpiralWaveClear(
        runId: string,
        wave: number,
        grants: readonly { owner: string; loot: readonly { kind: string; rarity: number; count: number }[] }[]
    ): Map<string, { applied: boolean; best: number }> {
        if (!runId || !Number.isSafeInteger(wave) || wave <= 0) throw new AccountError("badRequest");
        const out = new Map<string, { applied: boolean; best: number }>();
        if (!grants.length) return out;
        return this.transaction(() => {
            const now = this.now();
            const cutoff = now - 7 * DAY;
            if (this.db.prepare("SELECT 1 FROM spiral_claims WHERE claimed_at < ? LIMIT 1").get(cutoff)) {
                this.db.prepare("DELETE FROM spiral_claims WHERE claimed_at < ?").run(cutoff);
            }
            const claim = this.db.prepare("INSERT OR IGNORE INTO spiral_claims (run_id, wave, owner, claimed_at) VALUES (?, ?, ?, ?)");
            const saveBest = this.db.prepare(
                "INSERT INTO spiral_progress (owner, best_wave) VALUES (?, ?) ON CONFLICT(owner) DO UPDATE SET best_wave = max(best_wave, excluded.best_wave)"
            );
            const readBest = this.db.prepare("SELECT best_wave FROM spiral_progress WHERE owner=?");
            const seen = new Set<string>();
            for (const { owner, loot } of grants) {
                if (!owner || seen.has(owner)) continue;
                seen.add(owner);
                const applied = !!claim.run(runId, wave, owner, now).changes;
                if (applied) {
                    for (const item of loot) {
                        if (!Number.isInteger(item.rarity) || item.rarity < 0 || item.rarity > 7 ||
                            !Number.isSafeInteger(item.count) || item.count <= 0) {
                            throw new AccountError("item");
                        }
                        this.addBarrels(owner, item.kind, item.rarity, item.count);
                    }
                    saveBest.run(owner, wave);
                }
                const row = readBest.get(owner);
                out.set(owner, { applied, best: row ? Number(row.best_wave) : 0 });
            }
            return out;
        });
    }

    private addBarrels(id: string, kind: string, rarity: number, count: number): void {
        if (!Object.prototype.hasOwnProperty.call(WEAPON_BY_ID, kind)) throw new AccountError("item");
        this.db.prepare(`INSERT INTO barrels (owner,kind,rarity,count) VALUES (?,?,?,?)
            ON CONFLICT(owner,kind,rarity) DO UPDATE SET count=count+excluded.count`).run(id, kind, rarity, count);
    }

    start(key: string, core: string): Account {
        return this.transaction(() => {
            const id = this.owner(key);
            if (!isBasicCoreId(core)) throw new AccountError("item");
            if (!this.db.prepare("UPDATE accounts SET started=1 WHERE id=? AND started=0").run(id).changes) {
                throw new AccountError("started");
            }
            const unit = this.addCore(id, core);
            for (const [kind, n] of Object.entries(ECONOMY.starterBarrels)) this.addBarrels(id, kind, 0, n);
            this.changeAlloy(id, ECONOMY.starterAlloy, "starter", unit);
            this.insertLoadout(id, { unit, core: core as OwnedDraft["core"], name: "Starter",
                weapons: [{ kind: "cannon", rarity: 0, mount: 0, aim: 0 }] });
            return this.snapshot(id);
        });
    }

    private insertLoadout(owner: string, draft: OwnedDraft): string {
        const loadoutId = this.random(16).toString("hex");
        this.db.prepare("INSERT INTO loadouts VALUES (?,?,?)").run(owner, loadoutId, JSON.stringify(draft));
        return loadoutId;
    }

    saveLoadout(key: string, input: unknown): Account {
        return this.transaction(() => {
            const owner = this.owner(key);
            if (!input || typeof input !== "object") throw new AccountError("item");
            const raw = input as Partial<Account["loadouts"][number]>;
            const { unit, id } = raw;
            if (unit !== null && (typeof unit !== "string" || !/^[0-9a-f]{32}$/.test(unit))) throw new AccountError("item");
            const hasExplicitTalents = "talents" in raw && raw.talents !== undefined;
            if (hasExplicitTalents && !Array.isArray(raw.talents)) throw new AccountError("item");
            // Only pass CompactLoadout fields into the wire decoder (strip unit/id and redundant client wear on instances).
            const wireWeapons = Array.isArray(raw.weapons)
                ? raw.weapons.map((w) => {
                      if (!w || typeof w !== "object" || !("instanceId" in w) || !w.instanceId) return w;
                      const copy = { ...w };
                      delete copy.wear;
                      return copy;
                  })
                : raw.weapons;
            let decoded: CompactLoadout;
            try {
                decoded = decodeCompactLoadout(
                    JSON.stringify({
                        core: raw.core,
                        name: raw.name,
                        weapons: wireWeapons,
                        talents: hasExplicitTalents ? raw.talents : [],
                    }),
                );
            } catch (err) {
                if (err instanceof CodecError && err.code === "WIRE_SIZE_EXCEEDED") {
                    throw new AccountError("loadoutTooLarge");
                }
                throw new AccountError("item");
            }
            const account = this.snapshot(owner);
            const existing = id !== undefined ? account.loadouts.find(l => l.id === id) : undefined;
            const unitObj = account.cores.find(u => u.id === unit && u.core === decoded.core);
            let talents: string[];
            if (hasExplicitTalents) {
                talents = decoded.talents;
            } else if (existing) {
                const keep = existing.talents.filter(tid => {
                    const node = talentTreeNode(tid);
                    return node && (node.core === null || node.core === decoded.core);
                });
                talents = unitObj && !checkTalentSet(keep, unitObj.core, unitObj.level, unitObj.storyPoints)
                    ? keep
                    : [...(unitObj?.talents ?? [])];
            } else {
                talents = [...(unitObj?.talents ?? [])];
            }
            const draft: OwnedDraft = { unit, name: decoded.name, core: decoded.core, weapons: decoded.weapons, talents };
            // Keep incomplete conversions editable, never malformed designs.
            if (validateOwned(draft, account).errors.some(e => !["MISSING_BARREL", "MISSING_UNIT", "FP_EXCEEDED",
                "TOO_MANY_FUNCTION_PIECES", "TOO_MANY_OF_KIND"].includes(e.code))) {
                throw new AccountError("item");
            }
            if (id === undefined) {
                if (account.loadouts.length >= 50) throw new AccountError("loadoutLimit");
                this.insertLoadout(owner, draft);
            } else if (typeof id !== "string" || !this.db.prepare("UPDATE loadouts SET draft=? WHERE owner=? AND id=?")
                .run(JSON.stringify(draft), owner, id).changes) throw new AccountError("item");
            return this.snapshot(owner);
        });
    }

    removeLoadout(key: string, id: string): Account {
        return this.transaction(() => {
            const owner = this.owner(key);
            if (!this.db.prepare("DELETE FROM loadouts WHERE owner=? AND id=?").run(owner, id).changes) throw new AccountError("item");
            this.db.prepare("UPDATE accounts SET active_loadout=NULL WHERE id=? AND active_loadout=?").run(owner, id);
            return this.snapshot(owner);
        });
    }

    private addCraftTotals() {
        return this.db.prepare(`INSERT INTO craft_totals VALUES (?,?,?,?,?) ON CONFLICT(owner,kind,rarity)
            DO UPDATE SET successes=successes+excluded.successes, lost=lost+excluded.lost`);
    }

    private readCraftTotals(owner: string): NonNullable<Account["craftTotals"]> {
        return this.db.prepare(`SELECT kind, rarity, successes, lost FROM craft_totals
            WHERE owner=? AND (successes>0 OR lost>0)
            ORDER BY rarity DESC, successes DESC, lost DESC, kind ASC`)
            .all(owner)
            .map((row) => ({
                kind: String(row.kind) as WeaponId,
                rarity: Number(row.rarity) as Rarity,
                successes: Number(row.successes),
                lost: Number(row.lost),
            }));
    }

    /** Crafts once, or as often as five are left: with `all` from the whole stack, with `count` from that many of it. */
    craft(key: string, kind: string, rarity: unknown, all: unknown = false, count?: unknown, name?: unknown) {
        return this.transaction(() => {
            const owner = this.owner(key);
            const { cost, rates } = ECONOMY.craft;
            if (typeof all !== "boolean" || typeof rarity !== "number" || !Number.isInteger(rarity) || rarity < 0 || rarity >= rates.length) {
                throw new AccountError("item");
            }
            const row = this.db.prepare("SELECT count,pity FROM barrels WHERE owner=? AND kind=? AND rarity=?").get(owner, kind, rarity);
            const have = Number(row?.count ?? 0), used = count ?? have;
            if (!row || typeof used !== "number" || !Number.isInteger(used) || used < cost || used > have) throw new AccountError("item");
            const { count: left, pity, successes, lost } = craftBarrels(rarity, used, Number(row.pity), all || count !== undefined, this.roll);
            this.db.prepare("UPDATE barrels SET count=?, pity=? WHERE owner=? AND kind=? AND rarity=?")
                .run(have - used + left, pity, owner, kind, rarity);
            this.addCraftTotals().run(owner, kind, rarity, successes, lost);
            if (successes) {
                this.addBarrels(owner, kind, rarity + 1, successes);
                if (rarity === 6) {
                    this.recordWorldEvent({
                        type: "craft",
                        name: sanitizeAnnounceName(name),
                        kind: kind as WeaponId,
                        rarity: 7,
                        count: successes,
                    });
                }
            }
            return { account: { ...this.snapshot(owner), craftTotals: this.readCraftTotals(owner) }, summary: { successes, lost } };
        });
    }

    craftAll(key: string, name?: unknown) {
        return this.transaction(() => {
            const owner = this.owner(key);
            // Empty stacks can still have pity when a lower tier refills them.
            const barrels = this.db.prepare(`SELECT kind, rarity, count, pity FROM barrels
                WHERE owner=? ORDER BY kind, rarity`).all(owner) as unknown as Account["barrels"];
            const changes = craftAllBarrels(barrels, this.roll);
            if (!changes.length) throw new AccountError("item");

            const before = this.snapshot(owner);
            const save = this.db.prepare(`INSERT INTO barrels (owner,kind,rarity,count,pity) VALUES (?,?,?,?,?)
                ON CONFLICT(owner,kind,rarity) DO UPDATE SET count=excluded.count, pity=excluded.pity`);
            const totals = this.addCraftTotals();
            let successes = 0, lost = 0;
            const gained = [];
            const superCrafted = new Map<WeaponId, number>();
            for (const change of changes) {
                const { kind, rarity, count, pity, delta } = change;
                save.run(owner, kind, rarity, count, pity);
                if (change.successes || change.lost) {
                    totals.run(owner, kind, rarity, change.successes, change.lost);
                    successes += change.successes;
                    lost += change.lost;
                    if (rarity === 6 && change.successes > 0) {
                        superCrafted.set(kind, (superCrafted.get(kind) ?? 0) + change.successes);
                    }
                }
                if (delta > 0) gained.push({ kind, rarity, count: delta });
            }
            if (superCrafted.size > 0) {
                const playerName = sanitizeAnnounceName(name);
                for (const [kind, count] of superCrafted) {
                    this.recordWorldEvent({
                        type: "craft",
                        name: playerName,
                        kind,
                        rarity: 7,
                        count,
                    });
                }
            }
            gained.sort((a, b) => b.rarity - a.rarity);
            const summary: CraftSummary = { successes, lost, gained };
            const after = this.inventory(owner);
            const update = this.db.prepare("UPDATE loadouts SET draft=? WHERE owner=? AND id=?");
            for (const loadout of before.loadouts) {
                const weapons = refillWeapons(loadout.weapons, before.barrels, after.barrels);
                if (weapons === loadout.weapons) continue;
                const { unit, name, core, id, errors, talents } = loadout;
                const draft: OwnedDraft = { unit, name, core, weapons, talents };
                const next = validateOwned(draft, after);
                if (next.errors.some(e => !errors.some(old => old.code === e.code))) {
                    (summary.unfit ??= []).push(name);
                    continue;
                }
                update.run(JSON.stringify(draft), owner, id);
                (summary.refilled ??= []).push(name);
            }
            return { account: { ...this.snapshot(owner), craftTotals: this.readCraftTotals(owner) }, summary };
        });
    }

    private takeBarrels(owner: string, kind: string, rarity: number, count: number): void {
        if (!Number.isSafeInteger(count) || count <= 0 || !this.db.prepare(
            "UPDATE barrels SET count=count-? WHERE owner=? AND kind=? AND rarity=? AND count>=?"
        ).run(count, owner, kind, rarity, count).changes) throw new AccountError("item");
    }

    private changeEssence(id: string, amount: number, reason: string, reference: string, time = this.now()): void {
        const result = this.db.prepare("UPDATE accounts SET essence=essence+? WHERE id=? AND essence+?>=0").run(amount, id, amount);
        if (!result.changes) throw new AccountError("funds");
        this.db.prepare("INSERT INTO essence_ledger VALUES (?,?,?,?,?)").run(id, reason, amount, reference, time);
    }

    essenceLedger(key: string) {
        return this.transaction(() => this.db.prepare(
            "SELECT reason, amount, reference, time FROM essence_ledger WHERE owner=? ORDER BY rowid"
        ).all(this.owner(key)), false);
    }

    /** All of the stacks or, when one of them is not there, none. */
    absorb(key: string, stacks: unknown): Account {
        return this.transaction(() => {
            const owner = this.owner(key);
            if (!Array.isArray(stacks) || !stacks.length) throw new AccountError("item");
            const acctRow = this.db.prepare("SELECT alloy, alloy_sub FROM accounts WHERE id=?").get(owner);
            if (!acctRow) throw new AccountError("invalidKey");
            const scale = BigInt(ALLOY_SUB_SCALE);
            let runningAlloy = Number(acctRow.alloy);
            let carry = BigInt(Number(acctRow.alloy_sub));
            const now = this.now();
            for (const { kind, rarity, count } of stacks.map(stack => Object(stack))) {
                if (typeof kind !== "string" || typeof rarity !== "number" || !Number.isInteger(rarity) || rarity < 0 || rarity >= ECONOMY.absorbSub.length ||
                    typeof count !== "number" || !Number.isSafeInteger(count) || count <= 0) throw new AccountError("item");
                this.takeBarrels(owner, kind, rarity, count);
                carry += BigInt(count) * BigInt(ECONOMY.absorbSub[rarity]);
                const wholeBig = carry / scale;
                carry %= scale;
                if (wholeBig > BigInt(Number.MAX_SAFE_INTEGER)) throw new AccountError("item");
                const whole = Number(wholeBig);
                runningAlloy += whole;
                if (!Number.isSafeInteger(runningAlloy)) throw new AccountError("item");
                this.changeAlloy(owner, whole, "absorb", `${kind}:${rarity}:${count}`, now);
            }
            this.db.prepare("UPDATE accounts SET alloy_sub=? WHERE id=?").run(Number(carry), owner);
            return this.snapshot(owner);
        });
    }

    /** Converts Super barrels (`rarity === 7` only) into Essence (`1 Super = ECONOMY.superConvert`). */
    convert(key: string, stacks: unknown): Account {
        return this.transaction(() => {
            const owner = this.owner(key);
            if (!Array.isArray(stacks) || !stacks.length) throw new AccountError("item");
            const acctRow = this.db.prepare("SELECT essence FROM accounts WHERE id=?").get(owner);
            if (!acctRow) throw new AccountError("invalidKey");
            let running = Number(acctRow.essence);
            const now = this.now();
            for (const { kind, rarity, count } of stacks.map(stack => Object(stack))) {
                if (typeof kind !== "string" || rarity !== SUPER_CONVERT_RARITY ||
                    typeof count !== "number" || !Number.isSafeInteger(count) || count <= 0) throw new AccountError("item");
                const gain = count * ECONOMY.superConvert;
                if (!Number.isSafeInteger(gain) || !Number.isSafeInteger(running + gain)) throw new AccountError("item");
                this.takeBarrels(owner, kind, rarity, count);
                running += gain;
                this.changeEssence(owner, gain, "convert", `${kind}:${rarity}:${count}`, now);
            }
            return this.snapshot(owner);
        });
    }

    consumeBarrels(key: string, kind: string, rarity: number, count: number): Account {
        return this.transaction(() => {
            const owner = this.owner(key);
            this.takeBarrels(owner, kind, rarity, count);
            return this.snapshot(owner);
        });
    }

    buy(key: string, type: string, item: string): Account {
        return this.transaction(() => {
            const id = this.owner(key);
            if (!this.db.prepare("SELECT started FROM accounts WHERE id=?").get(id)!.started) throw new AccountError("choose");
            if (type === "core") {
                if (!isBasicCoreId(item)) throw new AccountError("item");
                const unit = this.addCore(id, item);
                this.changeAlloy(id, -ECONOMY.corePrice, "core", unit);
            } else if (type === "barrel") {
                if (WEAPON_BY_ID[item as keyof typeof WEAPON_BY_ID]?.exclusive) throw new AccountError("item");
                this.addBarrels(id, item, 0, 1);
                this.changeAlloy(id, -ECONOMY.barrelPrice, "barrel", item);
            } else throw new AccountError("item");
            return this.snapshot(id);
        });
    }

    private applyCoreWarpOutcome(
        owner: string,
        source: string,
        core: CoreId,
        outcome: "unlock" | "temper" | "overflow",
        temperAfter: number,
        refundAlloy: number | undefined,
        refundEssence: number | undefined,
        now: number,
        overflowReason = "warpOverflow",
    ): void {
        if (outcome === "unlock") {
            const unit = this.random(16).toString("hex");
            this.db.prepare("INSERT INTO core_units (owner, id, core, temper, temper_unlocked) VALUES (?, ?, ?, 0, 0)")
                .run(owner, unit, core);
        } else if (outcome === "temper") {
            const updated = this.db.prepare("UPDATE core_units SET temper_unlocked=? WHERE owner=? AND core=?")
                .run(temperAfter, owner, core);
            if (!updated.changes) throw new AccountError("item");
        } else {
            if (refundAlloy && refundAlloy > 0) {
                this.changeAlloy(owner, refundAlloy, overflowReason, `${source}:${core}`, now);
            }
            if (refundEssence && refundEssence > 0) {
                this.changeEssence(owner, refundEssence, overflowReason, `${source}:${core}`, now);
            }
        }
    }

    /** Manually activates unlocked Core Tempering nodes sequentially (`temper < next <= temper_unlocked`). */
    activateTemper(key: string, unitId: string, tierRaw?: unknown): Account {
        return this.transaction(() => {
            const owner = this.owner(key);
            const row = this.db.prepare("SELECT temper, temper_unlocked FROM core_units WHERE owner=? AND id=?")
                .get(owner, unitId);
            if (!row) throw new AccountError("item");
            const cur = clampCoreTemper(Number(row.temper ?? 0));
            const unlocked = clampCoreTemper(Math.max(cur, Number(row.temper_unlocked ?? cur)));
            const target = tierRaw === undefined
                ? cur + 1
                : typeof tierRaw === "number" && Number.isInteger(tierRaw)
                    ? tierRaw
                    : -1;
            if (target <= cur || target > unlocked) throw new AccountError("badRequest");
            this.db.prepare("UPDATE core_units SET temper=? WHERE owner=? AND id=?")
                .run(clampCoreTemper(target), owner, unitId);
            return this.snapshot(owner);
        });
    }

    private insertWarpHistory(owner: string, item: WarpPullResultItem, now: number): void {
        this.db.prepare(`INSERT INTO warp_history (
            owner, banner, stars, item_type, item_id, rarity, outcome,
            temper_after, refund_alloy, refund_essence, pity5_after, pity4_after, time
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
            owner,
            item.banner,
            item.stars,
            item.itemType,
            item.itemType === "core" ? item.core! : item.weapon!,
            item.rarity ?? 0,
            item.outcome,
            item.temperAfter ?? 0,
            item.refundAlloy ?? 0,
            item.refundEssence ?? 0,
            item.pity5After,
            item.pity4After,
            now,
        );
    }

    /** Exchanges integer Essence into Limited Warp Vouchers (`1 Essence = 10 Vouchers`). */
    warpExchange(key: string, essenceRaw: unknown): Account {
        return this.transaction(() => {
            const owner = this.owner(key);
            const row = this.db.prepare("SELECT started FROM accounts WHERE id=?").get(owner);
            if (!row?.started) throw new AccountError("choose");
            if (typeof essenceRaw !== "number" || !Number.isSafeInteger(essenceRaw) || essenceRaw <= 0) {
                throw new AccountError("badRequest");
            }
            const vouchers = essenceRaw * WARP_VOUCHERS_PER_ESSENCE;
            if (!Number.isSafeInteger(vouchers)) throw new AccountError("badRequest");
            const now = this.now();
            this.changeEssence(owner, -essenceRaw, "warpExchange", String(essenceRaw), now);
            this.changeWarpVouchers(owner, vouchers);
            return this.snapshot(owner);
        });
    }

    /** Executes 1 or 10 HSR-authentic Warp pulls using CSPRNG `node:crypto` rolls. */
    warp(key: string, bannerRaw: string, countRaw: unknown): { account: Account; results: WarpPullResultItem[] } {
        return this.transaction(() => {
            const owner = this.owner(key);
            const acct = this.db.prepare("SELECT started, warp_vouchers FROM accounts WHERE id=?").get(owner);
            if (!acct?.started) throw new AccountError("choose");
            if (!Object.prototype.hasOwnProperty.call(WARP_BANNER_BY_ID, bannerRaw)) {
                throw new AccountError("badRequest");
            }
            const bannerId = bannerRaw as WarpBannerId;
            const banner = WARP_BANNER_BY_ID[bannerId];
            const count: WarpPullCount | null = countRaw === 10 ? 10 : countRaw === 1 ? 1 : null;
            if (!count) throw new AccountError("badRequest");

            const now = this.now();
            if (banner.currency === "alloy") {
                const cost = count * WARP_STANDARD_ALLOY_COST;
                this.changeAlloy(owner, -cost, "warp", `${bannerId}:${count}`, now);
            } else {
                const haveVouchers = Number(acct.warp_vouchers);
                if (haveVouchers < count) {
                    const needEssence = Math.ceil((count - haveVouchers) / WARP_VOUCHERS_PER_ESSENCE);
                    this.changeEssence(owner, -needEssence, "warpAutoExchange", `${bannerId}:${needEssence}`, now);
                    this.changeWarpVouchers(owner, needEssence * WARP_VOUCHERS_PER_ESSENCE);
                }
                this.changeWarpVouchers(owner, -count);
            }

            const ownedTemperByCore = new Map<CoreId, number>();
            for (const row of this.db.prepare("SELECT core, temper, temper_unlocked FROM core_units WHERE owner=?").all(owner)) {
                ownedTemperByCore.set(
                    String(row.core) as CoreId,
                    clampCoreTemper(Math.max(Number(row.temper ?? 0), Number(row.temper_unlocked ?? 0))),
                );
            }

            const state = this.readWarpState(owner);
            const results = settleWarpBatch(bannerId, count, state, ownedTemperByCore, this.warpRng);

            for (const item of results) {
                if (item.itemType === "barrel") {
                    this.addBarrels(owner, item.weapon!, item.rarity!, 1);
                } else {
                    this.applyCoreWarpOutcome(
                        owner,
                        bannerId,
                        item.core!,
                        item.outcome as "unlock" | "temper" | "overflow",
                        item.temperAfter ?? 0,
                        item.refundAlloy,
                        item.refundEssence,
                        now,
                    );
                }
                this.insertWarpHistory(owner, item, now);
            }

            this.writeWarpState(owner, state);
            return { account: this.snapshot(owner), results };
        });
    }

    /** Claims the one-time 300-pull Standard 5★ selector on the Standard Warp banner. */
    warpSelect(key: string, coreRaw: string): { account: Account; result: WarpPullResultItem } {
        return this.transaction(() => {
            const owner = this.owner(key);
            const acct = this.db.prepare("SELECT started FROM accounts WHERE id=?").get(owner);
            if (!acct?.started) throw new AccountError("choose");
            if (!Object.prototype.hasOwnProperty.call(CORE_BY_ID, coreRaw) || !isStandard5CoreId(coreRaw as CoreId)) {
                throw new AccountError("item");
            }
            const core = coreRaw as CoreId;
            const state = this.readWarpState(owner);
            if (state.stdSelectorUsed || state.stdTotal < WARP_STANDARD_SELECTOR_THRESHOLD) {
                throw new AccountError("badRequest");
            }

            const ownedTemperByCore = new Map<CoreId, number>();
            for (const row of this.db.prepare("SELECT core, temper, temper_unlocked FROM core_units WHERE owner=?").all(owner)) {
                ownedTemperByCore.set(
                    String(row.core) as CoreId,
                    clampCoreTemper(Math.max(Number(row.temper ?? 0), Number(row.temper_unlocked ?? 0))),
                );
            }

            const now = this.now();
            const settled = settlePulledCore(core, ownedTemperByCore);
            this.applyCoreWarpOutcome(
                owner,
                "standard",
                core,
                settled.outcome,
                settled.temperAfter,
                settled.refundAlloy || undefined,
                settled.refundEssence || undefined,
                now,
            );
            state.stdSelectorUsed = true;
            this.writeWarpState(owner, state);

            const result: WarpPullResultItem = {
                banner: "standard",
                stars: 5,
                itemType: "core",
                core,
                outcome: settled.outcome,
                temperAfter: settled.temperAfter,
                ...(settled.refundAlloy ? { refundAlloy: settled.refundAlloy } : {}),
                pity5After: state.stdPity5,
                pity4After: state.stdPity4,
            };
            this.insertWarpHistory(owner, result, now);
            return { account: this.snapshot(owner), result };
        });
    }

    /** Returns recent Warp history entries, optionally filtered by `"standard"`, `"limited"`, or a specific `WarpBannerId`. */
    warpHistory(key: string, bannerFilter?: unknown, limitRaw?: unknown): WarpHistoryEntry[] {
        return this.transaction(() => {
            const owner = this.owner(key);
            const limit = typeof limitRaw === "number" && Number.isFinite(limitRaw)
                ? Math.max(1, Math.min(200, Math.trunc(limitRaw)))
                : 50;
            let rows: Record<string, unknown>[];
            if (bannerFilter === "limited") {
                rows = this.db.prepare(
                    "SELECT * FROM warp_history WHERE owner=? AND banner<>'standard' ORDER BY id DESC LIMIT ?",
                ).all(owner, limit);
            } else if (typeof bannerFilter === "string" && Object.prototype.hasOwnProperty.call(WARP_BANNER_BY_ID, bannerFilter)) {
                rows = this.db.prepare(
                    "SELECT * FROM warp_history WHERE owner=? AND banner=? ORDER BY id DESC LIMIT ?",
                ).all(owner, bannerFilter, limit);
            } else {
                rows = this.db.prepare(
                    "SELECT * FROM warp_history WHERE owner=? ORDER BY id DESC LIMIT ?",
                ).all(owner, limit);
            }
            return rows.map((r): WarpHistoryEntry => {
                const itemType = String(r.item_type) === "core" ? "core" : "barrel";
                const refundAlloy = Number(r.refund_alloy);
                const refundEssence = Number(r.refund_essence);
                return {
                    banner: String(r.banner) as WarpBannerId,
                    stars: Number(r.stars) as 3 | 4 | 5,
                    itemType,
                    ...(itemType === "core"
                        ? { core: String(r.item_id) as CoreId, temperAfter: Number(r.temper_after) }
                        : { weapon: String(r.item_id) as WeaponId, rarity: Number(r.rarity) as Rarity }),
                    outcome: String(r.outcome) as WarpPullOutcomeKind,
                    ...(refundAlloy > 0 ? { refundAlloy } : {}),
                    ...(refundEssence > 0 ? { refundEssence } : {}),
                    pity5After: Number(r.pity5_after),
                    pity4After: Number(r.pity4_after),
                    time: Number(r.time),
                };
            });
        }, false);
    }

    private insertWeaponInstance(
        owner: string,
        kind: WeaponId,
        caseId: WeaponCaseId,
        wear: number,
        statTrak: boolean,
        now: number,
    ): string {
        const id = this.random(16).toString("hex");
        this.db.prepare(
            `INSERT INTO weapon_instances (id, owner, kind, case_id, rarity, wear, stat_trak, kills, locked, created)
             VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`,
        ).run(id, owner, kind, caseId, CASE_SUPER_RARITY, clampWear(wear), statTrak ? 1 : 0, now);
        return id;
    }

    private insertCaseHistory(
        owner: string,
        source: "open" | "tradeup",
        item: CaseOpenResultItem,
        now: number,
    ): void {
        this.db.prepare(
            `INSERT INTO case_history (
                owner, case_id, source, tier, is_limited, weapon, rarity, qty,
                instance_id, wear, stat_trak, pity_after, guaranteed_after, time
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
            owner,
            item.caseId,
            source,
            item.tier,
            item.isLimited ? 1 : 0,
            item.weapon,
            item.rarity,
            item.qty,
            item.instanceId ?? "",
            item.wear ?? -1,
            item.statTrak ? 1 : 0,
            item.pityAfter,
            item.guaranteedAfter ? 1 : 0,
            now,
        );
    }

    /** Opens `1` or `10` CS-style Weapon Cases (`5` Vouchers each; auto-exchanges Essence 1:10 if short). */
    caseOpen(key: string, caseIdRaw: string, countRaw: unknown): { account: Account; results: CaseOpenResultItem[] } {
        return this.transaction(() => {
            const owner = this.owner(key);
            const acct = this.db.prepare("SELECT started, warp_vouchers FROM accounts WHERE id=?").get(owner);
            if (!acct?.started) throw new AccountError("choose");
            if (!Object.prototype.hasOwnProperty.call(WEAPON_CASE_BY_ID, caseIdRaw)) {
                throw new AccountError("badRequest");
            }
            const caseId = caseIdRaw as WeaponCaseId;
            const count: CaseOpenCount | null = countRaw === 10 ? 10 : countRaw === 1 ? 1 : null;
            if (!count) throw new AccountError("badRequest");

            const now = this.now();
            const voucherCost = count * CASE_OPEN_VOUCHER_COST;
            const haveVouchers = Number(acct.warp_vouchers);
            if (haveVouchers < voucherCost) {
                const needEssence = Math.ceil((voucherCost - haveVouchers) / WARP_VOUCHERS_PER_ESSENCE);
                this.changeEssence(owner, -needEssence, "caseAutoExchange", `${caseId}:${needEssence}`, now);
                this.changeWarpVouchers(owner, needEssence * WARP_VOUCHERS_PER_ESSENCE);
            }
            this.changeWarpVouchers(owner, -voucherCost);

            const warpState = this.readWarpState(owner);
            const caseState = {
                casePity: warpState.casePity ?? 0,
                caseGuaranteed: warpState.caseGuaranteed ?? false,
                caseTotal: warpState.caseTotal ?? 0,
            };
            const settled = settleCaseBatch(caseId, count, caseState, this.warpRng);
            warpState.casePity = caseState.casePity;
            warpState.caseGuaranteed = caseState.caseGuaranteed;
            warpState.caseTotal = caseState.caseTotal;

            const results: CaseOpenResultItem[] = [];
            for (const item of settled) {
                if (item.isLimited) {
                    const instanceId = this.insertWeaponInstance(
                        owner,
                        item.weapon,
                        caseId,
                        item.wear!,
                        Boolean(item.statTrak),
                        now,
                    );
                    const fullItem: CaseOpenResultItem = { ...item, instanceId };
                    this.insertCaseHistory(owner, "open", fullItem, now);
                    results.push(fullItem);
                } else {
                    this.addBarrels(owner, item.weapon, item.rarity, item.qty);
                    this.insertCaseHistory(owner, "open", item, now);
                    results.push(item);
                }
            }
            this.writeWarpState(owner, warpState);
            return { account: this.snapshot(owner), results };
        });
    }

    /** CS Trade-Up Contract: consumes 3 unlocked same-case limited instances and forges 1 new instance. */
    caseTradeUp(
        key: string,
        caseIdRaw: string,
        instanceIdsRaw: unknown,
    ): { account: Account; result: CaseOpenResultItem } {
        return this.transaction(() => {
            const owner = this.owner(key);
            const acct = this.db.prepare("SELECT started FROM accounts WHERE id=?").get(owner);
            if (!acct?.started) throw new AccountError("choose");
            if (!Object.prototype.hasOwnProperty.call(WEAPON_CASE_BY_ID, caseIdRaw)) {
                throw new AccountError("badRequest");
            }
            const caseId = caseIdRaw as WeaponCaseId;
            if (!Array.isArray(instanceIdsRaw) || instanceIdsRaw.length !== CASE_TRADEUP_INPUT_COUNT) {
                throw new AccountError("badRequest");
            }
            const ids = instanceIdsRaw.map((v) => (typeof v === "string" ? v : ""));
            if (ids.some((id) => !id) || new Set(ids).size !== CASE_TRADEUP_INPUT_COUNT) {
                throw new AccountError("badRequest");
            }
            const rows = this.db.prepare(
                `SELECT id, case_id, wear, stat_trak, locked FROM weapon_instances
                 WHERE owner=? AND id IN (?,?,?)`,
            ).all(owner, ids[0], ids[1], ids[2]);
            if (rows.length !== CASE_TRADEUP_INPUT_COUNT) throw new AccountError("item");
            for (const r of rows) {
                if (String(r.case_id) !== caseId) throw new AccountError("badRequest");
                if (Number(r.locked)) throw new AccountError("badRequest");
            }

            const now = this.now();
            const out = settleCaseTradeUp(
                caseId,
                rows.map((r) => ({ wear: Number(r.wear), statTrak: Boolean(r.stat_trak) })),
                this.warpRng,
            );
            this.db.prepare("DELETE FROM weapon_instances WHERE owner=? AND id IN (?,?,?)")
                .run(owner, ids[0], ids[1], ids[2]);
            const instanceId = this.insertWeaponInstance(owner, out.weapon, caseId, out.wear, out.statTrak, now);
            const warpState = this.readWarpState(owner);
            const result: CaseOpenResultItem = {
                caseId,
                tier: "gold",
                isLimited: true,
                weapon: out.weapon,
                rarity: CASE_SUPER_RARITY,
                qty: 1,
                instanceId,
                wear: out.wear,
                statTrak: out.statTrak,
                pityAfter: warpState.casePity ?? 0,
                guaranteedAfter: warpState.caseGuaranteed ?? false,
            };
            this.insertCaseHistory(owner, "tradeup", result, now);
            return { account: this.snapshot(owner), result };
        });
    }

    /** Toggles lock protection on an owned Weapon Case instance. */
    caseLock(key: string, idRaw: string, lockedRaw: unknown): Account {
        return this.transaction(() => {
            const owner = this.owner(key);
            if (typeof lockedRaw !== "boolean") throw new AccountError("badRequest");
            const res = this.db.prepare("UPDATE weapon_instances SET locked=? WHERE owner=? AND id=?")
                .run(lockedRaw ? 1 : 0, owner, idRaw);
            if (!res.changes) throw new AccountError("item");
            return this.snapshot(owner);
        });
    }

    /** Dismantles an unlocked Weapon Case instance for fixed Alloy (`30,000` Alloy, never Essence/Vouchers). */
    caseDismantle(key: string, idRaw: string): { account: Account; alloy: number } {
        return this.transaction(() => {
            const owner = this.owner(key);
            const row = this.db.prepare("SELECT kind, locked FROM weapon_instances WHERE owner=? AND id=?")
                .get(owner, idRaw);
            if (!row) throw new AccountError("item");
            if (Number(row.locked)) throw new AccountError("badRequest");
            this.db.prepare("DELETE FROM weapon_instances WHERE owner=? AND id=?").run(owner, idRaw);
            this.changeAlloy(owner, CASE_DISMANTLE_ALLOY, "caseDismantle", `${String(row.kind)}:${idRaw}`, this.now());
            return { account: this.snapshot(owner), alloy: CASE_DISMANTLE_ALLOY };
        });
    }

    /** Returns recent Weapon Case open & trade-up history entries. */
    caseHistory(key: string, caseIdFilter?: unknown, limitRaw?: unknown): CaseHistoryEntry[] {
        return this.transaction(() => {
            const owner = this.owner(key);
            const limit = typeof limitRaw === "number" && Number.isFinite(limitRaw)
                ? Math.max(1, Math.min(200, Math.trunc(limitRaw)))
                : 60;
            const rows = typeof caseIdFilter === "string" && Object.prototype.hasOwnProperty.call(WEAPON_CASE_BY_ID, caseIdFilter)
                ? this.db.prepare("SELECT * FROM case_history WHERE owner=? AND case_id=? ORDER BY id DESC LIMIT ?")
                    .all(owner, caseIdFilter, limit)
                : this.db.prepare("SELECT * FROM case_history WHERE owner=? ORDER BY id DESC LIMIT ?")
                    .all(owner, limit);
            return rows.map((r): CaseHistoryEntry => {
                const wearVal = Number(r.wear);
                const instId = String(r.instance_id ?? "");
                return {
                    caseId: String(r.case_id) as WeaponCaseId,
                    source: String(r.source) === "tradeup" ? "tradeup" : "open",
                    tier: String(r.tier) as CaseDropTier,
                    isLimited: Boolean(r.is_limited),
                    weapon: String(r.weapon) as WeaponId,
                    rarity: Number(r.rarity) as Rarity,
                    qty: Number(r.qty),
                    ...(instId ? { instanceId: instId } : {}),
                    ...(wearVal >= 0 ? { wear: clampWear(wearVal) } : {}),
                    ...(r.stat_trak ? { statTrak: true } : {}),
                    pityAfter: Number(r.pity_after),
                    guaranteedAfter: Boolean(r.guaranteed_after),
                    time: Number(r.time),
                };
            });
        }, false);
    }

    /** Accumulates StatTrak™ combat kills in memory; persisted in batched transactions via `flushWeaponKills`. */
    queueWeaponKills(owner: string, instanceId: string, delta = 1): void {
        if (!owner || !instanceId || !Number.isSafeInteger(delta) || delta <= 0) return;
        let byInstance = this.pendingWeaponKills.get(owner);
        if (!byInstance) this.pendingWeaponKills.set(owner, byInstance = new Map());
        byInstance.set(instanceId, (byInstance.get(instanceId) ?? 0) + delta);
    }

    /** Flushes pending StatTrak™ kills (for one account, a set of accounts, or all) in one transaction; no-op when empty. */
    flushWeaponKills(owners?: string | Iterable<string>): boolean {
        const batch: [owner: string, instanceId: string, delta: number][] = [];
        if (typeof owners === "string") {
            const byInstance = this.pendingWeaponKills.get(owners);
            if (byInstance) {
                for (const [instanceId, delta] of byInstance) {
                    if (delta > 0) batch.push([owners, instanceId, delta]);
                }
            }
        } else if (owners !== undefined) {
            const seen = new Set<string>();
            for (const acct of owners) {
                if (seen.has(acct)) continue;
                seen.add(acct);
                const byInstance = this.pendingWeaponKills.get(acct);
                if (!byInstance) continue;
                for (const [instanceId, delta] of byInstance) {
                    if (delta > 0) batch.push([acct, instanceId, delta]);
                }
            }
        } else {
            for (const [acct, byInstance] of this.pendingWeaponKills) {
                for (const [instanceId, delta] of byInstance) {
                    if (delta > 0) batch.push([acct, instanceId, delta]);
                }
            }
        }
        if (!batch.length) return true;
        try {
            this.transaction(() => {
                const stmt = this.db.prepare(
                    "UPDATE weapon_instances SET kills=kills+? WHERE owner=? AND id=? AND stat_trak=1",
                );
                for (const [acct, instanceId, delta] of batch) {
                    stmt.run(delta, acct, instanceId);
                }
            });
        } catch (err) {
            if (!this.weaponKillFlushWarned) {
                this.weaponKillFlushWarned = true;
                console.warn("Flushing StatTrak kills failed", err);
            }
            return false;
        }
        this.weaponKillFlushWarned = false;
        // Subtract only committed deltas so kills queued during the write are preserved.
        for (const [acct, instanceId, delta] of batch) {
            const byInstance = this.pendingWeaponKills.get(acct);
            if (!byInstance) continue;
            const remaining = (byInstance.get(instanceId) ?? 0) - delta;
            if (remaining > 0) byInstance.set(instanceId, remaining);
            else {
                byInstance.delete(instanceId);
                if (byInstance.size === 0) this.pendingWeaponKills.delete(acct);
            }
        }
        return true;
    }

    /** Increments persistent StatTrak™ kill counter on an owned weapon instance (non-Sandbox combat kills). */
    incrementWeaponKills(owner: string, instanceId: string, delta = 1): void {
        if (!owner || !instanceId || delta <= 0) return;
        this.transaction(() => {
            this.db.prepare(
                "UPDATE weapon_instances SET kills=kills+? WHERE owner=? AND id=? AND stat_trak=1",
            ).run(delta, owner, instanceId);
        });
    }
}
