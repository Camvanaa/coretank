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
import type {
    Account,
    BestiaryEntry,
    CircuitInstance,
    CircuitStack,
    CoreUnit,
    CraftSummary,
    EtchBatchSkipCounts,
    EtchHistoryEntry,
    InscribeResultItem,
    InscribeSummary,
    OwnedDraft,
    OwnedEtchedBarrel,
    Session,
    SquadMember,
    WeaponInstance,
} from "../../../shared/src/account";
import type { CompactLoadout } from "../../../shared/src/loadout/schema";
import { EXPEDITION, parentZone, pool, type BossKind, type Species } from "../../../shared/src/catalog/expedition";
import { CHAPTERS, TEXT_COLLECTION_POINTS, type ChapterId } from "../../../shared/src/catalog/story";
import { currentStep, storyPoints, textId, textPoint, textReward, zoneOpen, zoneTextsComplete, type StoryProgress, type StorySteps } from "../../../shared/src/story";
import { checkpointsOf } from "../../../shared/src/zoneMap";
import type { ZoneId } from "../../../shared/src/layeredMap";
import type { SpiralRanks } from "../../../shared/src/spiral";
import { CodecError, decodeCompactLoadout } from "../../../shared/src/loadout/codec";
import { refillWeapons } from "../../../shared/src/loadout/match";
import { angularDistanceDeg } from "../../../shared/src/loadout/geometry";
import {
    ETCHED_MAX_PROGRAM_LENGTH,
    isInscribableWeapon,
    maxAimDeviationDeg,
    validateOwned,
    validateProgramEntry,
} from "../../../shared/src/loadout/validate";
import { programFP } from "../../../shared/src/program/cost";
import {
    ETCH_DISMANTLE_ALLOY,
    ETCH_ESSENCE_COST,
    ETCH_MERGE_COUNT,
    ETCH_REFORGE_BATCH_COUNT,
    ETCH_REFORGE_ESSENCE_COST,
    mergeEtchedBarrel,
    nextEtchPity,
    normalizePendingEtchStats,
    planEtchBatchMerge,
    rollEtchedStats,
    rollEtchQuality,
    rollInscription,
} from "../../../shared/src/program/etch";
import type { CircuitVariant, EtchQuality, EtchedStats, ProgramEntry } from "../../../shared/src/program/types";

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
    // v28: Programmable barrels, inscribed circuits, limited circuit instances, etch pity & history.
    `ALTER TABLE accounts ADD COLUMN etch_pity INTEGER NOT NULL DEFAULT 0 CHECK (etch_pity >= 0);
     CREATE TABLE etched_barrels (
        id TEXT PRIMARY KEY,
        owner TEXT NOT NULL REFERENCES accounts(id),
        quality INTEGER NOT NULL CHECK (quality BETWEEN 1 AND 6),
        stats TEXT NOT NULL,
        pending_stats TEXT,
        program TEXT NOT NULL DEFAULT '[]',
        locked INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0, 1)),
        created INTEGER NOT NULL
     ) STRICT;
     CREATE INDEX etched_barrels_owner ON etched_barrels(owner, quality DESC, created DESC);
     CREATE TABLE circuits (
        owner TEXT NOT NULL REFERENCES accounts(id),
        kind TEXT NOT NULL,
        rarity INTEGER NOT NULL CHECK (rarity BETWEEN 0 AND 7),
        variant INTEGER NOT NULL DEFAULT 0 CHECK (variant BETWEEN 0 AND 4),
        count INTEGER NOT NULL CHECK (count >= 0),
        PRIMARY KEY (owner, kind, rarity, variant)
     ) STRICT;
     CREATE TABLE circuit_instances (
        id TEXT PRIMARY KEY,
        owner TEXT NOT NULL REFERENCES accounts(id),
        kind TEXT NOT NULL,
        variant INTEGER NOT NULL DEFAULT 0 CHECK (variant BETWEEN 0 AND 4),
        wear REAL NOT NULL,
        stat_trak INTEGER NOT NULL DEFAULT 0 CHECK (stat_trak IN (0, 1)),
        kills INTEGER NOT NULL DEFAULT 0 CHECK (kills >= 0),
        barrel TEXT,
        created INTEGER NOT NULL
     ) STRICT;
     CREATE INDEX circuit_instances_owner ON circuit_instances(owner, created DESC);
     CREATE INDEX circuit_instances_barrel ON circuit_instances(barrel) WHERE barrel IS NOT NULL;
     CREATE TABLE etch_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner TEXT NOT NULL REFERENCES accounts(id),
        action TEXT NOT NULL,
        detail TEXT NOT NULL,
        time INTEGER NOT NULL
     ) STRICT;
     CREATE INDEX etch_history_owner_id ON etch_history(owner, id DESC);`,
    // v29: The name a player went by and when, for the list of the best Spiral waves. The login name stays private.
    `ALTER TABLE spiral_progress ADD COLUMN name TEXT NOT NULL DEFAULT '';
     ALTER TABLE spiral_progress ADD COLUMN reached INTEGER NOT NULL DEFAULT 0;
     CREATE INDEX spiral_progress_rank ON spiral_progress(best_wave DESC, reached);`,
    // v30: Track spawned display name and active-chat flag on admitted connections for cross-zone whisper and invite lookup.
    `ALTER TABLE admissions ADD COLUMN name TEXT NOT NULL DEFAULT '';
     ALTER TABLE admissions ADD COLUMN playing INTEGER NOT NULL DEFAULT 0;`,
    // v31: Chapter 7 ('guards', 6 Bosses) inserted before First Forge; preserve First Forge access without backfilling rewards.
    `INSERT INTO story (owner, zone, steps, kills)
     SELECT owner, 'guards', 6, 0
     FROM (
        SELECT owner FROM story
        WHERE zone IN ('fields', 'wastes', 'ruins', 'stormheights', 'frozensea', 'citadel')
          AND steps >= 5
        GROUP BY owner
        HAVING COUNT(*) = 6
        UNION
        SELECT owner FROM story
        WHERE zone = 'firstforge' AND steps > 0
     )
     WHERE 1
     ON CONFLICT(owner, zone) DO UPDATE SET steps = max(steps, 6), kills = 0;`,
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

const SQLITE_IN_CHUNK = 400;

function parsePendingStatsCell(raw: unknown): EtchedStats[] | undefined {
    if (raw === null || raw === undefined) return undefined;
    return normalizePendingEtchStats(JSON.parse(String(raw)));
}

function parseUniqueIdList(raw: unknown): string[] {
    if (!Array.isArray(raw) || raw.length === 0) throw new AccountError("badRequest");
    const ids: string[] = [];
    const seen = new Set<string>();
    for (const v of raw) {
        if (typeof v !== "string" || v.length === 0 || seen.has(v)) {
            throw new AccountError("badRequest");
        }
        seen.add(v);
        ids.push(v);
    }
    return ids;
}

const VARIANT_TO_CODE: Readonly<Record<CircuitVariant, number>> = {
    hit: 1,
    timer: 2,
    expire: 3,
    double: 4,
};

const CODE_TO_VARIANT: readonly (CircuitVariant | undefined)[] = [
    undefined,
    "hit",
    "timer",
    "expire",
    "double",
];

function variantToCode(variant?: CircuitVariant): number {
    return variant ? VARIANT_TO_CODE[variant] : 0;
}

function codeToVariant(code: number): CircuitVariant | undefined {
    return CODE_TO_VARIANT[code];
}

const etchedIds = (weapons: CompactLoadout["weapons"]): string[] =>
    weapons.flatMap((w) => w.kind === "etched" && w.instanceId ? [w.instanceId] : []);

function stripHydratedWeapons(weapons: CompactLoadout["weapons"]): CompactLoadout["weapons"] {
    return weapons.map((w) => {
        if (w.kind === "etched") {
            const copy = { ...w };
            delete copy.etched;
            delete copy.wear;
            return copy;
        }
        if (w.instanceId && w.wear !== undefined) {
            const copy = { ...w };
            delete copy.wear;
            return copy;
        }
        return w;
    });
}

/**
 * Hydrate authoritative server wear onto weapons matching owned inventory; keep regular mounts up to owned barrel count.
 * A programmable barrel keeps the program that it was mounted with, as nothing checks the fire points of a living tank again.
 */
export function ownedWeapons(
    account: Pick<Account, "barrels" | "weaponInstances" | "etched">,
    weapons: CompactLoadout["weapons"],
) {
    const remaining = account.barrels.map(b => b.count);
    const instances = new Map<string, WeaponInstance>();
    for (const inst of account.weaponInstances ?? []) instances.set(inst.id, inst);
    const etchedMap = new Map<string, OwnedEtchedBarrel>();
    for (const barrel of account.etched ?? []) etchedMap.set(barrel.id, barrel);
    const usedInst = new Set<string>();
    const usedEtched = new Set<string>();
    const out: CompactLoadout["weapons"] = [];
    for (const w of weapons) {
        if (w.kind === "etched") {
            const barrel = w.instanceId ? etchedMap.get(w.instanceId) : undefined;
            if (barrel && !usedEtched.has(barrel.id)) {
                usedEtched.add(barrel.id);
                const next: CompactLoadout["weapons"][number] = {
                    kind: "etched",
                    rarity: 0,
                    instanceId: barrel.id,
                    etched: w.etched ?? { quality: barrel.quality, stats: barrel.stats, program: barrel.program },
                };
                if (w.mount !== undefined) next.mount = w.mount;
                if (w.aim !== undefined) next.aim = w.aim;
                out.push(next);
            }
            continue;
        }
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
    etchedBarrels?: readonly OwnedEtchedBarrel[] | undefined,
): CompactLoadout["weapons"] {
    const byId = new Map<string, WeaponInstance>();
    for (const inst of instances ?? []) byId.set(inst.id, inst);
    const etchedById = new Map<string, OwnedEtchedBarrel>();
    for (const barrel of etchedBarrels ?? []) etchedById.set(barrel.id, barrel);
    return weapons.map((w) => {
        if (w.kind === "etched") {
            const copy = { ...w };
            delete copy.etched;
            delete copy.wear;
            const barrel = copy.instanceId ? etchedById.get(copy.instanceId) : undefined;
            if (barrel) {
                copy.etched = { quality: barrel.quality, stats: barrel.stats, program: barrel.program };
            }
            return copy;
        }
        let next = w;
        if (next.etched !== undefined) {
            next = { ...next };
            delete next.etched;
        }
        if (!next.instanceId) return next;
        const inst = byId.get(next.instanceId);
        if (!inst || inst.kind !== next.kind) return next;
        return { ...next, rarity: inst.rarity, wear: inst.wear };
    });
}

const DAY = 86400000;
/** Places on the list of the best Spiral waves. */
const SPIRAL_RANKS = 50;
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
            owner: key => this.owner(key), loadout: owner => this.activeLoadout(owner), canEnter: (owner, zone) => this.canEnter(owner, zone),
            level: owner => this.highestLevel(owner) });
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
            if (spec.exclusive || kind === "etched") continue;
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
        for (const [chapterId, chapter] of Object.entries(CHAPTERS)) {
            if (chapter) this.writeSteps(id, chapterId as ChapterId, steps, chapter.steps.length);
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

    private readEtchedBarrels(owner: string, ids?: readonly string[]): OwnedEtchedBarrel[] {
        if (ids && !ids.length) return [];
        const rows = this.db.prepare(
            `SELECT id, quality, stats, pending_stats, program, locked, created
             FROM etched_barrels WHERE owner=?${ids ? ` AND id IN (${ids.map(() => "?")})` : ""} ORDER BY quality DESC, created DESC`,
        ).all(owner, ...(ids ?? []));
        return rows.map((r) => {
            const barrel: OwnedEtchedBarrel = {
                id: String(r.id),
                quality: Number(r.quality) as EtchQuality,
                stats: JSON.parse(String(r.stats)) as EtchedStats,
                program: JSON.parse(String(r.program)) as ProgramEntry[],
                locked: Boolean(r.locked),
                createdAt: Number(r.created),
            };
            const pendingStats = parsePendingStatsCell(r.pending_stats);
            if (pendingStats) barrel.pendingStats = pendingStats;
            return barrel;
        });
    }

    private readCircuits(owner: string): CircuitStack[] {
        const rows = this.db.prepare(
            `SELECT kind, rarity, variant, count FROM circuits
             WHERE owner=? AND count>0 ORDER BY kind, rarity, variant`,
        ).all(owner);
        return rows.map((r) => {
            const variant = codeToVariant(Number(r.variant));
            return {
                kind: String(r.kind) as WeaponId,
                rarity: Number(r.rarity) as Rarity,
                ...(variant !== undefined ? { variant } : {}),
                count: Number(r.count),
            };
        });
    }

    private readCircuitInstances(owner: string): CircuitInstance[] {
        const rows = this.db.prepare(
            `SELECT id, kind, variant, wear, stat_trak, kills, barrel, created
             FROM circuit_instances WHERE owner=? ORDER BY wear ASC, created DESC`,
        ).all(owner);
        return rows.map((r) => {
            const variant = codeToVariant(Number(r.variant));
            return {
                id: String(r.id),
                kind: String(r.kind) as WeaponId,
                ...(variant !== undefined ? { variant } : {}),
                wear: clampWear(Number(r.wear)),
                statTrak: Boolean(r.stat_trak),
                kills: Number(r.kills),
                barrel: r.barrel === null || r.barrel === undefined ? null : String(r.barrel),
                createdAt: Number(r.created),
            };
        });
    }

    private inventory(id: string): Pick<Account, "cores" | "barrels" | "weaponInstances" | "etched"> {
        const cores = this.db.prepare(`${unitProgress} WHERE u.owner=? ORDER BY u.rowid`)
            .all(id).map(readUnit);
        const barrels = this.db.prepare(`SELECT kind, rarity, count, pity FROM barrels
            WHERE owner=? AND count>0 ORDER BY kind, rarity`).all(id);
        const weaponInstances = this.readWeaponInstances(id);
        const etched = this.readEtchedBarrels(id);
        return {
            cores,
            barrels: barrels as unknown as Account["barrels"],
            weaponInstances,
            ...(etched.length ? { etched } : {}),
        };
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
            "SELECT started, alloy, alloy_sub, essence, warp_vouchers, claimed_day, active_loadout, etch_pity FROM accounts WHERE id=?",
        ).get(id)!;
        const nextCheckIn = row.claimed_day === null ? null : (Number(row.claimed_day) + 1) * DAY;
        const inventory = this.inventory(id);
        const circuits = this.readCircuits(id);
        const circuitInstances = this.readCircuitInstances(id);
        const etchPity = Number(row.etch_pity ?? 0);
        const warp = this.readWarpState(id);
        const loadouts = this.db.prepare("SELECT id,draft FROM loadouts WHERE owner=? ORDER BY rowid").all(id).map(row => {
            const rawDraft: OwnedDraft = JSON.parse(String(row.draft));
            const unit = inventory.cores.find(u => u.id === rawDraft.unit);
            const talents = Array.isArray(rawDraft.talents) ? rawDraft.talents : [...(unit?.talents ?? [])];
            const draft: OwnedDraft & { talents: string[] } = {
                ...rawDraft,
                talents,
                weapons: hydrateLoadoutWeapons(rawDraft.weapons, inventory.weaponInstances, inventory.etched),
            };
            const errors = validateOwned(draft, inventory).errors;
            return { ...draft, id: String(row.id), errors, power: unit ? powerRating(unit.level, draft.weapons) : 0 };
        });
        return { id, pvpAlloy:this.pvpToday(id,this.now()), pvpCap:ECONOMY.pvp.dailyCap, started: Boolean(row.started), ...inventory,
            ...(etchPity > 0 ? { etchPity } : {}),
            ...(circuits.length ? { circuits } : {}),
            ...(circuitInstances.length ? { circuitInstances } : {}),
            loadouts,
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
            this.db.prepare("INSERT INTO admissions (owner,login,service) VALUES (?,?,?)").run(owner, login, service);
            return login;
        });
    }

    setAdmissionPlayer(login: number, name: string, playing: boolean) {
        if (!Number.isSafeInteger(login) || login <= 0) return;
        this.db.prepare("UPDATE admissions SET name=?, playing=? WHERE login=?").run(name, playing ? 1 : 0, login);
    }

    findOnlinePlayersByName(name: string, excludeOwner = "", excludeService = ""): { owner: string; name: string; service: string }[] {
        if (!name) return [];
        const rows = excludeService
            ? this.db.prepare("SELECT owner, name, service FROM admissions WHERE playing=1 AND name=? AND owner!=? AND service!=?").all(name, excludeOwner, excludeService)
            : this.db.prepare("SELECT owner, name, service FROM admissions WHERE playing=1 AND name=? AND owner!=?").all(name, excludeOwner);
        return rows.map(r => ({ owner: String(r.owner), name: String(r.name), service: String(r.service) }));
    }

    findOnlinePlayerByOwner(owner: string): { owner: string; name: string; service: string } | undefined {
        if (!owner) return undefined;
        const r = this.db.prepare("SELECT owner, name, service FROM admissions WHERE owner=? AND playing=1").get(owner);
        return r ? { owner: String(r.owner), name: String(r.name), service: String(r.service) } : undefined;
    }

    listOnlinePlayers(excludeOwner = "", excludeService = ""): { owner: string; name: string; service: string }[] {
        const rows = excludeService
            ? this.db.prepare("SELECT owner, name, service FROM admissions WHERE playing=1 AND name!='' AND owner!=? AND service!=?").all(excludeOwner, excludeService)
            : this.db.prepare("SELECT owner, name, service FROM admissions WHERE playing=1 AND name!='' AND owner!=?").all(excludeOwner);
        return rows.map(r => ({ owner: String(r.owner), name: String(r.name), service: String(r.service) }));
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
            const chapter = row.zone as ChapterId;
            steps[chapter] = Number(row.steps);
            kills[chapter] = Number(row.kills);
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

    private writeSteps(owner: string, chapter: ChapterId, steps: StorySteps, done: number) {
        steps[chapter] = done;
        this.db.prepare(`INSERT INTO story (owner,zone,steps) VALUES (?,?,?)
            ON CONFLICT(owner,zone) DO UPDATE SET steps=excluded.steps, kills=0`).run(owner, chapter, done);
        this.syncStoryPoints(owner, steps);
    }

    setStorySteps(owner: string, chapter: ChapterId, done: number) {
        const entry = CHAPTERS[chapter];
        if (!entry || !Number.isInteger(done) || done < 0 || done > entry.steps.length) throw new AccountError("badRequest");
        return this.transaction(() => {
            const { steps } = this.chapters(owner);
            this.writeSteps(owner, chapter, steps, done);
            return steps;
        });
    }

    private storyReward(owner: string, unit: string, reason: "story" | "text", reference: string, reward: { alloy: number; xp: number }) {
        this.changeAlloy(owner, reward.alloy, reason, reference);
        const exists = this.db.prepare("SELECT 1 FROM core_units WHERE id=? AND owner=?").get(unit, owner);
        return exists ? this.award(unit, reward.xp) : 0;
    }

    completeStep(owner: string, unit: string, chapter: ChapterId, expected: number) {
        return this.transaction(() => {
            const { steps, kills } = this.chapters(owner), step = currentStep(chapter, steps);
            if (!step || (steps[chapter] ?? 0) !== expected) {
                return { applied: false, steps, kills: kills[chapter] ?? 0, rewarded: false, xp: 0 };
            }
            this.writeSteps(owner, chapter, steps, expected + 1);
            // An administrator can rewind a chapter, but cannot claim the same reward again.
            const ref = `${chapter}:${expected + 1}`;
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
        const weaponInstances = draft.weapons.some(w => !!w.instanceId && w.kind !== "etched") ? this.readWeaponInstances(owner) : [];
        const etched = this.readEtchedBarrels(owner, etchedIds(draft.weapons));
        const hydrated = hydrateLoadoutWeapons(draft.weapons, weaponInstances, etched);
        if (!unit || validateOwned({ ...draft, weapons: hydrated }, { cores: [readUnit(unit)], barrels, weaponInstances, etched }).errors.length) return;
        const weapons = hydrated.map(({ kind, rarity, mount, aim, wear }) => ({
            kind, rarity, mount, aim, ...(wear !== undefined ? { wear } : {}),
        }));
        return { core: draft.core, level: Number(unit.level), weapons };
    }

    /** Highest core level of an account, matching `unitProgress` (1 before any core is owned). */
    private highestLevel(owner: string): number {
        const row = this.db.prepare(
            `SELECT coalesce(max(CASE WHEN u.level = ${DEFAULT_TANK_LEVEL} THEN a.shared_level ELSE u.level END), 1) AS level
             FROM core_units u JOIN accounts a ON a.id=u.owner WHERE u.owner=?`,
        ).get(owner);
        return Number(row?.level ?? 1);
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
        const weapons = hydrateLoadoutWeapons(saved.weapons, account.weaponInstances, account.etched);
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
                    const hydratedDraft = draft.weapons.some(w => w.kind === "etched")
                        ? { ...draft, weapons: hydrateLoadoutWeapons(draft.weapons, undefined, this.readEtchedBarrels(owner, etchedIds(draft.weapons))) }
                        : draft;
                    this.checkLiveTalentConstraints(hydratedDraft, unit, next);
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
                    const hydratedDraft = draft.weapons.some(w => w.kind === "etched")
                        ? { ...draft, weapons: hydrateLoadoutWeapons(draft.weapons, undefined, this.readEtchedBarrels(owner, etchedIds(draft.weapons))) }
                        : draft;
                    this.checkLiveTalentConstraints(hydratedDraft, unit, next);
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
                        item.kind === "etched" ||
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

    /** The best waves of all accounts, and the place of the one that asks. */
    spiralRanks(key: string): SpiralRanks {
        const owner = this.owner(key);
        return this.transaction(() => {
            const rows = this.db.prepare(`SELECT owner, name, best_wave FROM spiral_progress WHERE best_wave > 0
                ORDER BY best_wave DESC, reached, rowid LIMIT ?`).all(SPIRAL_RANKS);
            const total = Number(this.db.prepare("SELECT count(*) AS n FROM spiral_progress WHERE best_wave > 0").get()!.n);
            const mine = this.db.prepare(`SELECT best_wave, 1 + (SELECT count(*) FROM spiral_progress o WHERE o.best_wave > p.best_wave
                OR o.best_wave = p.best_wave AND (o.reached < p.reached OR o.reached = p.reached AND o.rowid < p.rowid)) AS rank
                FROM spiral_progress p WHERE owner=? AND best_wave > 0`).get(owner);
            return {
                rows: rows.map((row, i) => ({ rank: i + 1, name: String(row.name), wave: Number(row.best_wave), self: row.owner === owner })),
                own: mine ? { rank: Number(mine.rank), wave: Number(mine.best_wave) } : null,
                total,
            };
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
        grants: readonly { owner: string; name?: string; loot: readonly { kind: string; rarity: number; count: number }[] }[]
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
                `INSERT INTO spiral_progress (owner, best_wave, name, reached) VALUES (?, ?, ?, ?) ON CONFLICT(owner) DO UPDATE SET
                    reached = CASE WHEN excluded.best_wave > best_wave THEN excluded.reached ELSE reached END,
                    name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE name END,
                    best_wave = max(best_wave, excluded.best_wave)`
            );
            const readBest = this.db.prepare("SELECT best_wave FROM spiral_progress WHERE owner=?");
            const seen = new Set<string>();
            for (const { owner, name = "", loot } of grants) {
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
                    saveBest.run(owner, wave, name, now);
                }
                const row = readBest.get(owner);
                out.set(owner, { applied, best: row ? Number(row.best_wave) : 0 });
            }
            return out;
        });
    }

    private addBarrels(id: string, kind: string, rarity: number, count: number): void {
        if (kind === "etched" || !Object.prototype.hasOwnProperty.call(WEAPON_BY_ID, kind)) throw new AccountError("item");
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
            // Only pass CompactLoadout fields into the wire decoder (strip client-supplied etched and redundant instance wear).
            const wireWeapons = Array.isArray(raw.weapons)
                ? raw.weapons.map((w) => {
                      if (!w || typeof w !== "object" || Array.isArray(w)) return w;
                      if ("etched" in w || (w.instanceId && "wear" in w)) {
                          const copy = { ...w };
                          delete copy.etched;
                          if (copy.instanceId) delete copy.wear;
                          return copy;
                      }
                      return w;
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
            const ownedEtchedIds = new Set((account.etched ?? []).map((b) => b.id));
            for (const w of decoded.weapons) {
                if (w.kind === "etched" && (!w.instanceId || !ownedEtchedIds.has(w.instanceId))) {
                    throw new AccountError("item");
                }
            }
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
            const storedWeapons = stripHydratedWeapons(decoded.weapons);
            const draft: OwnedDraft = { unit, name: decoded.name, core: decoded.core, weapons: storedWeapons, talents };
            const hydratedDraft: OwnedDraft = {
                ...draft,
                weapons: hydrateLoadoutWeapons(storedWeapons, account.weaponInstances, account.etched),
            };
            // Keep incomplete conversions editable, never malformed designs.
            if (validateOwned(hydratedDraft, account).errors.some(e => !["MISSING_BARREL", "MISSING_UNIT", "FP_EXCEEDED",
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
                const draft: OwnedDraft = { unit, name, core, weapons: stripHydratedWeapons(weapons), talents };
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

    private addCircuits(
        owner: string,
        kind: WeaponId,
        rarity: Rarity,
        variant: CircuitVariant | undefined,
        count: number,
    ): void {
        const code = variantToCode(variant);
        this.db.prepare(
            `INSERT INTO circuits (owner, kind, rarity, variant, count) VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(owner, kind, rarity, variant) DO UPDATE SET count=count+excluded.count`,
        ).run(owner, kind, rarity, code, count);
    }

    private takeCircuits(
        owner: string,
        kind: WeaponId,
        rarity: Rarity,
        variant: CircuitVariant | undefined,
        count: number,
    ): void {
        const code = variantToCode(variant);
        if (!Number.isSafeInteger(count) || count <= 0 || !this.db.prepare(
            "UPDATE circuits SET count=count-? WHERE owner=? AND kind=? AND rarity=? AND variant=? AND count>=?",
        ).run(count, owner, kind, rarity, code, count).changes) throw new AccountError("item");
        this.db.prepare("DELETE FROM circuits WHERE owner=? AND kind=? AND rarity=? AND variant=? AND count=0")
            .run(owner, kind, rarity, code);
    }

    private recordEtchHistory(
        owner: string,
        action: string,
        detail: Record<string, unknown>,
        time = this.now(),
    ): void {
        this.db.prepare("INSERT INTO etch_history (owner, action, detail, time) VALUES (?, ?, ?, ?)")
            .run(owner, action, JSON.stringify(detail), time);
    }

    /** Reads all saved loadouts once and returns max mounted barrel stack counts and referenced instance ids. */
    private usedLoadoutResources(owner: string): { barrels: Map<string, number>; instances: Set<string> } {
        const rows = this.db.prepare("SELECT draft FROM loadouts WHERE owner=?").all(owner);
        const barrels = new Map<string, number>();
        const instances = new Set<string>();
        for (const row of rows) {
            const draft: OwnedDraft = JSON.parse(String(row.draft));
            const perLoadout = new Map<string, number>();
            for (const w of draft.weapons) {
                if (w.instanceId) instances.add(w.instanceId);
                if (w.kind !== "etched" && !w.instanceId) {
                    const k = `${w.kind}:${w.rarity}`;
                    perLoadout.set(k, (perLoadout.get(k) ?? 0) + 1);
                }
            }
            for (const [k, c] of perLoadout) {
                if (c > (barrels.get(k) ?? 0)) barrels.set(k, c);
            }
        }
        return { barrels, instances };
    }

    private fetchOwnedEtchedRows(
        owner: string,
        ids: readonly string[],
    ): { id: string; quality: EtchQuality; stats: EtchedStats; program: ProgramEntry[]; locked: boolean; hasPending: boolean }[] {
        const out: { id: string; quality: EtchQuality; stats: EtchedStats; program: ProgramEntry[]; locked: boolean; hasPending: boolean }[] = [];
        for (let i = 0; i < ids.length; i += SQLITE_IN_CHUNK) {
            const slice = ids.slice(i, i + SQLITE_IN_CHUNK);
            const rows = this.db.prepare(
                `SELECT id, quality, stats, program, locked, pending_stats FROM etched_barrels
                 WHERE owner=? AND id IN (${slice.map(() => "?").join(",")})`,
            ).all(owner, ...slice);
            for (const r of rows) {
                out.push({
                    id: String(r.id),
                    quality: Number(r.quality) as EtchQuality,
                    stats: JSON.parse(String(r.stats)) as EtchedStats,
                    program: JSON.parse(String(r.program)) as ProgramEntry[],
                    locked: Boolean(r.locked),
                    hasPending: parsePendingStatsCell(r.pending_stats) !== undefined,
                });
            }
        }
        if (out.length !== ids.length) throw new AccountError("item");
        return out;
    }

    private classifyEtchedMutable(
        row: { readonly id: string; readonly locked: boolean; readonly hasPending: boolean },
        usedInstances: ReadonlySet<string>,
    ): "ok" | "locked" | "inUse" | "pendingReforge" {
        if (row.locked) return "locked";
        if (row.hasPending) return "pendingReforge";
        if (usedInstances.has(row.id)) return "inUse";
        return "ok";
    }

    private deleteOwnedEtched(owner: string, ids: readonly string[]): void {
        for (let i = 0; i < ids.length; i += SQLITE_IN_CHUNK) {
            const slice = ids.slice(i, i + SQLITE_IN_CHUNK);
            this.db.prepare(
                `DELETE FROM etched_barrels WHERE owner=? AND id IN (${slice.map(() => "?").join(",")})`,
            ).run(owner, ...slice);
        }
    }

    /** Returns every inscribed circuit mounted in the given barrels back to inventory in aggregated writes. */
    private returnBarrelsProgramsToInventory(
        owner: string,
        items: readonly { readonly id: string; readonly program: readonly ProgramEntry[] }[],
    ): void {
        if (!items.length) return;
        const stacks = new Map<string, { kind: WeaponId; rarity: Rarity; variant?: CircuitVariant; count: number }>();
        const barrelIds: string[] = [];
        for (const item of items) {
            barrelIds.push(item.id);
            for (const entry of item.program) {
                if ("barrel" in entry && !entry.instance) {
                    const k = `${entry.barrel}:${entry.rarity}:${entry.variant ?? ""}`;
                    const cur = stacks.get(k);
                    if (cur) cur.count++;
                    else stacks.set(k, { kind: entry.barrel, rarity: entry.rarity, variant: entry.variant, count: 1 });
                }
            }
        }
        for (const s of stacks.values()) {
            this.addCircuits(owner, s.kind, s.rarity, s.variant, s.count);
        }
        for (let i = 0; i < barrelIds.length; i += SQLITE_IN_CHUNK) {
            const slice = barrelIds.slice(i, i + SQLITE_IN_CHUNK);
            this.db.prepare(
                `UPDATE circuit_instances SET barrel=NULL WHERE owner=? AND barrel IN (${slice.map(() => "?").join(",")})`,
            ).run(owner, ...slice);
        }
    }

    /** Returns every inscribed circuit mounted in `barrelId` back to the account's circuit stock or unmounted instances. */
    private returnBarrelProgramToInventory(
        owner: string,
        barrelId: string,
        program: readonly ProgramEntry[],
    ): void {
        this.returnBarrelsProgramsToInventory(owner, [{ id: barrelId, program }]);
    }

    /** Etches `1` or `10` programmable barrels (1 Essence each, 10-roll pity for quality IV+). */
    etch(key: string, countRaw: unknown): { account: Account; results: OwnedEtchedBarrel[]; pityAfter: number } {
        return this.transaction(() => {
            const owner = this.owner(key);
            const acct = this.db.prepare("SELECT started, etch_pity FROM accounts WHERE id=?").get(owner);
            if (!acct?.started) throw new AccountError("choose");
            const count: 1 | 10 | null = countRaw === 10 ? 10 : countRaw === 1 ? 1 : null;
            if (!count) throw new AccountError("badRequest");

            const now = this.now();
            const cost = count * ETCH_ESSENCE_COST;
            this.changeEssence(owner, -cost, "etch", String(count), now);

            let pity = Number(acct.etch_pity ?? 0);
            const results: OwnedEtchedBarrel[] = [];
            const insert = this.db.prepare(
                `INSERT INTO etched_barrels (id, owner, quality, stats, program, locked, created)
                 VALUES (?, ?, ?, ?, '[]', 0, ?)`,
            );
            for (let i = 0; i < count; i++) {
                const quality = rollEtchQuality(pity, this.warpRng);
                pity = nextEtchPity(pity, quality);
                const stats = rollEtchedStats(quality, this.warpRng);
                const id = this.random(16).toString("hex");
                insert.run(id, owner, quality, JSON.stringify(stats), now);
                results.push({ id, quality, stats, program: [], locked: false, createdAt: now });
            }

            this.db.prepare("UPDATE accounts SET etch_pity=? WHERE id=?").run(pity, owner);
            this.recordEtchHistory(owner, "etch", {
                count,
                cost,
                pityAfter: pity,
                ids: results.map((r) => r.id),
                qualities: results.map((r) => r.quality),
            }, now);
            return { account: this.snapshot(owner), results, pityAfter: pity };
        });
    }

    /** Reforges a programmable barrel's stats 1 or 10 times (1 Essence each), saving candidate stats until picked. */
    etchReforge(
        key: string,
        id: string,
        countRaw?: unknown,
    ): { account: Account; id: string; currentStats: EtchedStats; pendingStats: EtchedStats[] } {
        const count = countRaw === undefined ? 1 : countRaw;
        if (count !== 1 && count !== ETCH_REFORGE_BATCH_COUNT) throw new AccountError("badRequest");
        return this.transaction(() => {
            const owner = this.owner(key);
            const acct = this.db.prepare("SELECT started FROM accounts WHERE id=?").get(owner);
            if (!acct?.started) throw new AccountError("choose");
            const row = this.db.prepare(
                "SELECT quality, stats, pending_stats FROM etched_barrels WHERE id=? AND owner=?",
            ).get(id, owner);
            if (!row) throw new AccountError("item");
            if (parsePendingStatsCell(row.pending_stats) !== undefined) {
                throw new AccountError("pendingReforge");
            }

            const now = this.now();
            const cost = count * ETCH_REFORGE_ESSENCE_COST;
            this.changeEssence(owner, -cost, "etchReforge", count === 1 ? id : `${id}:${count}`, now);
            const quality = Number(row.quality) as EtchQuality;
            const currentStats = JSON.parse(String(row.stats)) as EtchedStats;
            const pendingStats: EtchedStats[] = [];
            for (let i = 0; i < count; i++) {
                pendingStats.push(rollEtchedStats(quality, this.warpRng));
            }
            this.db.prepare("UPDATE etched_barrels SET pending_stats=? WHERE id=? AND owner=?")
                .run(JSON.stringify(pendingStats), id, owner);
            this.recordEtchHistory(owner, "reforge", { id, quality, count, cost }, now);
            return { account: this.snapshot(owner), id, currentStats, pendingStats };
        });
    }

    /** Resolves a pending reforge by keeping `"old"` stats or adopting `"new"` candidate at `index` (default 0 for single). */
    etchReforgePick(
        key: string,
        id: string,
        pickRaw: string,
        indexRaw?: unknown,
    ): { account: Account; id: string; pick: "new" | "old"; index?: number; stats: EtchedStats; programCleared?: boolean } {
        return this.transaction(() => {
            const owner = this.owner(key);
            if (pickRaw !== "new" && pickRaw !== "old") throw new AccountError("badRequest");
            const row = this.db.prepare(
                "SELECT stats, pending_stats, program FROM etched_barrels WHERE id=? AND owner=?",
            ).get(id, owner);
            if (!row) throw new AccountError("item");
            const candidates = parsePendingStatsCell(row.pending_stats);
            if (!candidates?.length) throw new AccountError("badRequest");

            const currentStats = JSON.parse(String(row.stats)) as EtchedStats;
            let finalStats = currentStats;
            let programCleared = false;
            let chosenIndex: number | undefined;

            if (pickRaw === "new") {
                if (indexRaw === undefined) {
                    if (candidates.length !== 1) throw new AccountError("badRequest");
                    chosenIndex = 0;
                } else {
                    if (typeof indexRaw !== "number" || !Number.isInteger(indexRaw) || indexRaw < 0 || indexRaw >= candidates.length) {
                        throw new AccountError("badRequest");
                    }
                    chosenIndex = indexRaw;
                }
                finalStats = candidates[chosenIndex];
                const program = JSON.parse(String(row.program)) as ProgramEntry[];
                if (programFP(program) > finalStats.capacity) {
                    this.returnBarrelProgramToInventory(owner, id, program);
                    this.db.prepare("UPDATE etched_barrels SET stats=?, pending_stats=NULL, program='[]' WHERE id=? AND owner=?")
                        .run(JSON.stringify(finalStats), id, owner);
                    programCleared = true;
                } else {
                    this.db.prepare("UPDATE etched_barrels SET stats=?, pending_stats=NULL WHERE id=? AND owner=?")
                        .run(JSON.stringify(finalStats), id, owner);
                }
            } else {
                this.db.prepare("UPDATE etched_barrels SET pending_stats=NULL WHERE id=? AND owner=?")
                    .run(id, owner);
            }

            this.recordEtchHistory(owner, "reforge-pick", {
                id,
                pick: pickRaw,
                ...(chosenIndex !== undefined ? { index: chosenIndex, total: candidates.length } : {}),
                ...(programCleared ? { programCleared: true } : {}),
            });
            return {
                account: this.snapshot(owner),
                id,
                pick: pickRaw,
                ...(chosenIndex !== undefined ? { index: chosenIndex } : {}),
                stats: finalStats,
                ...(programCleared ? { programCleared: true } : {}),
            };
        });
    }

    /**
     * Merges programmable barrels 3→1:
     * - Single mode (`!batch`): strictly requires 3 unlocked, unused, same-quality (< 6) barrels.
     * - Batch mode (`batch === true`): groups eligible `< 6` barrels by quality, merges complete triples (keeping stronger remainders),
     *   and skips locked / in-use / pending-reforge / tier-VI barrels with counts reported in `skipped`.
     */
    etchMerge(
        key: string,
        idsRaw: unknown,
        batchRaw?: unknown,
    ): {
        account: Account;
        result?: OwnedEtchedBarrel;
        results: OwnedEtchedBarrel[];
        consumed: number;
        skipped: EtchBatchSkipCounts;
    } {
        if (batchRaw !== undefined && typeof batchRaw !== "boolean") throw new AccountError("badRequest");
        const isBatch = batchRaw === true;
        return this.transaction(() => {
            const owner = this.owner(key);
            const acct = this.db.prepare("SELECT started FROM accounts WHERE id=?").get(owner);
            if (!acct?.started) throw new AccountError("choose");

            const ids = parseUniqueIdList(idsRaw);
            if (!isBatch && ids.length !== ETCH_MERGE_COUNT) throw new AccountError("badRequest");
            const rows = this.fetchOwnedEtchedRows(owner, ids);
            const usedInstances = this.usedLoadoutResources(owner).instances;

            const skipped: EtchBatchSkipCounts = { locked: 0, inUse: 0, pendingReforge: 0, maxQuality: 0, remainder: 0 };
            const eligible: typeof rows = [];

            if (!isBatch) {
                const quality = rows[0].quality;
                if (quality >= 6) throw new AccountError("badRequest");
                for (const r of rows) {
                    if (r.quality !== quality) throw new AccountError("badRequest");
                    const state = this.classifyEtchedMutable(r, usedInstances);
                    if (state !== "ok") throw new AccountError(state);
                    eligible.push(r);
                }
            } else {
                for (const r of rows) {
                    if (r.quality >= 6) {
                        skipped.maxQuality = (skipped.maxQuality ?? 0) + 1;
                        continue;
                    }
                    const state = this.classifyEtchedMutable(r, usedInstances);
                    if (state !== "ok") {
                        skipped[state]++;
                        continue;
                    }
                    eligible.push(r);
                }
            }

            const plan = planEtchBatchMerge(eligible);
            skipped.remainder = plan.remainder.length;
            const now = this.now();
            const created: OwnedEtchedBarrel[] = [];
            const byQuality: Record<string, number> = {};

            if (plan.totalConsumed > 0) {
                const toConsume = plan.groups.flatMap((g) => g.consume);
                this.returnBarrelsProgramsToInventory(owner, toConsume);
                this.deleteOwnedEtched(owner, toConsume.map((b) => b.id));

                const insert = this.db.prepare(
                    `INSERT INTO etched_barrels (id, owner, quality, stats, program, locked, created)
                     VALUES (?, ?, ?, ?, '[]', 0, ?)`,
                );
                for (const group of plan.groups) {
                    byQuality[String(group.toQuality)] = (byQuality[String(group.toQuality)] ?? 0) + group.mergeCount;
                    for (let i = 0; i < group.mergeCount; i++) {
                        const merged = mergeEtchedBarrel(group.fromQuality, this.warpRng)!;
                        const newId = this.random(16).toString("hex");
                        insert.run(newId, owner, merged.quality, JSON.stringify(merged.stats), now);
                        created.push({
                            id: newId,
                            quality: merged.quality,
                            stats: merged.stats,
                            program: [],
                            locked: false,
                            createdAt: now,
                        });
                    }
                }

                const hasSkipped = skipped.locked + skipped.inUse + skipped.pendingReforge + (skipped.maxQuality ?? 0) + (skipped.remainder ?? 0) > 0;
                if (created.length === 1 && plan.groups.length === 1) {
                    const g = plan.groups[0];
                    this.recordEtchHistory(owner, "merge", {
                        fromIds: g.consume.map((b) => b.id),
                        fromQuality: g.fromQuality,
                        id: created[0].id,
                        quality: created[0].quality,
                        ...(hasSkipped ? { skipped } : {}),
                    }, now);
                } else {
                    this.recordEtchHistory(owner, "merge", {
                        batch: true,
                        consumed: plan.totalConsumed,
                        created: created.length,
                        byQuality,
                        ...(hasSkipped ? { skipped } : {}),
                    }, now);
                }
            }

            return {
                account: this.snapshot(owner),
                ...(created.length === 1 ? { result: created[0] } : {}),
                results: created,
                consumed: plan.totalConsumed,
                skipped,
            };
        });
    }

    /**
     * Dismantles one (`{ id }`) or multiple (`{ ids }`) unlocked, unused programmable barrels for 30,000 Alloy each.
     * In batch mode, locked / in-use / pending-reforge barrels are automatically skipped and reported in `skipped`.
     */
    etchDismantle(
        key: string,
        body: Record<string, unknown>,
    ): { account: Account; alloy: number; dismantled: number; skipped: EtchBatchSkipCounts } {
        const isSingle = body.ids === undefined;
        const ids = parseUniqueIdList(isSingle ? [body.id] : body.ids);

        return this.transaction(() => {
            const owner = this.owner(key);
            const rows = this.fetchOwnedEtchedRows(owner, ids);
            const usedInstances = this.usedLoadoutResources(owner).instances;
            const skipped: EtchBatchSkipCounts = { locked: 0, inUse: 0, pendingReforge: 0 };
            const eligible: typeof rows = [];

            for (const r of rows) {
                const state = this.classifyEtchedMutable(r, usedInstances);
                if (state !== "ok") {
                    if (isSingle) throw new AccountError(state);
                    skipped[state]++;
                    continue;
                }
                eligible.push(r);
            }

            let totalAlloy = 0;
            if (eligible.length > 0) {
                this.returnBarrelsProgramsToInventory(owner, eligible);
                this.deleteOwnedEtched(owner, eligible.map((b) => b.id));
                const now = this.now();
                totalAlloy = eligible.length * ETCH_DISMANTLE_ALLOY;
                const ref = eligible.length === 1 ? `${eligible[0].quality}:${eligible[0].id}` : `batch:${eligible.length}`;
                this.changeAlloy(owner, totalAlloy, "etchDismantle", ref, now);
                const hasSkipped = skipped.locked + skipped.inUse + skipped.pendingReforge > 0;
                if (eligible.length === 1) {
                    this.recordEtchHistory(owner, "dismantle", {
                        id: eligible[0].id,
                        quality: eligible[0].quality,
                        alloy: totalAlloy,
                        ...(hasSkipped ? { skipped } : {}),
                    }, now);
                } else {
                    const qualities: Record<string, number> = {};
                    for (const b of eligible) {
                        const qk = String(b.quality);
                        qualities[qk] = (qualities[qk] ?? 0) + 1;
                    }
                    this.recordEtchHistory(owner, "dismantle", {
                        batch: true,
                        count: eligible.length,
                        qualities,
                        alloy: totalAlloy,
                        ...(hasSkipped ? { skipped } : {}),
                    }, now);
                }
            }

            return { account: this.snapshot(owner), alloy: totalAlloy, dismantled: eligible.length, skipped };
        });
    }

    /** Locks or unlocks one (`{ id, locked }`) or multiple (`{ ids, locked }`) owned programmable barrels. */
    etchLock(
        key: string,
        body: Record<string, unknown>,
    ): { account: Account; updated: number } {
        const { locked } = body;
        if (typeof locked !== "boolean") throw new AccountError("badRequest");
        const ids = parseUniqueIdList(body.ids === undefined ? [body.id] : body.ids);

        return this.transaction(() => {
            const owner = this.owner(key);
            // Verify every requested id exists and belongs to `owner` before updating.
            this.fetchOwnedEtchedRows(owner, ids);
            const flag = locked ? 1 : 0;
            for (let i = 0; i < ids.length; i += SQLITE_IN_CHUNK) {
                const slice = ids.slice(i, i + SQLITE_IN_CHUNK);
                this.db.prepare(
                    `UPDATE etched_barrels SET locked=? WHERE owner=? AND id IN (${slice.map(() => "?").join(",")})`,
                ).run(flag, owner, ...slice);
            }
            return { account: this.snapshot(owner), updated: ids.length };
        });
    }

    /**
     * Inscribes regular barrels (`{ kind, rarity, count: 1 | 10 | "all" }`), a limited Weapon Case instance (`{ instanceId }`),
     * or a batch (`{ stacks, instanceIds }`) into projectile circuits in one atomic transaction.
     */
    inscribe(
        key: string,
        body: Record<string, unknown>,
    ): { account: Account; results: InscribeResultItem[]; summary: InscribeSummary } {
        const hasBatch = body.stacks !== undefined || body.instanceIds !== undefined;
        const hasInstance = "instanceId" in body && body.instanceId !== undefined;
        const hasSingleRegular = body.kind !== undefined || body.rarity !== undefined || body.count !== undefined;

        if (hasBatch && (hasInstance || hasSingleRegular)) throw new AccountError("badRequest");

        const stackSpecs: { kind: WeaponId; rarity: Rarity; count: number | "all" }[] = [];
        let instanceIds: string[] = [];

        if (hasBatch) {
            if (body.stacks !== undefined) {
                if (!Array.isArray(body.stacks)) throw new AccountError("badRequest");
                const seenStack = new Set<string>();
                for (const raw of body.stacks) {
                    if (!raw || typeof raw !== "object") throw new AccountError("badRequest");
                    const item = raw as Record<string, unknown>;
                    const kindRaw = item.kind;
                    const rarityRaw = item.rarity;
                    const countRaw = item.count === undefined ? "all" : item.count;
                    if (typeof kindRaw !== "string" || !Object.prototype.hasOwnProperty.call(WEAPON_BY_ID, kindRaw)) {
                        throw new AccountError("item");
                    }
                    if (!isInscribableWeapon(kindRaw) || WEAPON_BY_ID[kindRaw].exclusive === "case") {
                        throw new AccountError("badRequest");
                    }
                    if (typeof rarityRaw !== "number" || !Number.isInteger(rarityRaw) || rarityRaw < 0 || rarityRaw > 7) {
                        throw new AccountError("badRequest");
                    }
                    const validCount = countRaw === "all" || (typeof countRaw === "number" && Number.isSafeInteger(countRaw) && countRaw > 0);
                    if (!validCount) throw new AccountError("badRequest");
                    const sk = `${kindRaw}:${rarityRaw}`;
                    if (seenStack.has(sk)) throw new AccountError("badRequest");
                    seenStack.add(sk);
                    stackSpecs.push({ kind: kindRaw as WeaponId, rarity: rarityRaw as Rarity, count: countRaw as number | "all" });
                }
            }
            if (body.instanceIds !== undefined) {
                if (!Array.isArray(body.instanceIds)) throw new AccountError("badRequest");
                if (body.instanceIds.length > 0) instanceIds = parseUniqueIdList(body.instanceIds);
            }
            if (stackSpecs.length === 0 && instanceIds.length === 0) throw new AccountError("badRequest");
        } else if (hasInstance) {
            if (typeof body.instanceId !== "string" || body.instanceId.length === 0) {
                throw new AccountError("badRequest");
            }
            if (body.kind !== undefined || body.rarity !== undefined || (body.count !== undefined && body.count !== 1)) {
                throw new AccountError("badRequest");
            }
            instanceIds = [body.instanceId];
        } else {
            const kindRaw = body.kind;
            const rarityRaw = body.rarity;
            const countRaw = body.count;
            if (typeof kindRaw !== "string" || !Object.prototype.hasOwnProperty.call(WEAPON_BY_ID, kindRaw)) {
                throw new AccountError("item");
            }
            if (!isInscribableWeapon(kindRaw) || WEAPON_BY_ID[kindRaw].exclusive === "case") {
                throw new AccountError("badRequest");
            }
            if (typeof rarityRaw !== "number" || !Number.isInteger(rarityRaw) || rarityRaw < 0 || rarityRaw > 7) {
                throw new AccountError("badRequest");
            }
            if (countRaw !== 1 && countRaw !== 10 && countRaw !== "all") {
                throw new AccountError("badRequest");
            }
            stackSpecs.push({ kind: kindRaw as WeaponId, rarity: rarityRaw as Rarity, count: countRaw });
        }

        if (instanceIds.length > 0) {
            // Flush queued StatTrak kills before potentially moving instances into circuit_instances.
            this.flushWeaponKills(this.owner(key));
        }

        return this.transaction(() => {
            const owner = this.owner(key);
            const acct = this.db.prepare("SELECT started FROM accounts WHERE id=?").get(owner);
            if (!acct?.started) throw new AccountError("choose");
            const now = this.now();
            const used = this.usedLoadoutResources(owner);

            // Validate regular stacks up front.
            const resolvedStacks: { kind: WeaponId; rarity: Rarity; count: number }[] = [];
            const readBarrel = this.db.prepare("SELECT count FROM barrels WHERE owner=? AND kind=? AND rarity=?");
            for (const spec of stackSpecs) {
                const row = readBarrel.get(owner, spec.kind, spec.rarity);
                const have = Number(row?.count ?? 0);
                const needed = used.barrels.get(`${spec.kind}:${spec.rarity}`) ?? 0;
                const avail = Math.max(0, have - needed);
                if (spec.count === "all") {
                    if (have <= 0) throw new AccountError("item");
                    if (avail <= 0) throw new AccountError("inUse");
                    resolvedStacks.push({ kind: spec.kind, rarity: spec.rarity, count: avail });
                } else {
                    if (have < spec.count) throw new AccountError("item");
                    if (avail < spec.count) throw new AccountError("inUse");
                    resolvedStacks.push({ kind: spec.kind, rarity: spec.rarity, count: spec.count });
                }
            }

            // Validate limited instances up front.
            const resolvedInstances: { id: string; kind: WeaponId; rarity: Rarity; wear: number; statTrak: boolean; kills: number }[] = [];
            if (instanceIds.length > 0) {
                const byId = new Map<string, typeof resolvedInstances[number]>();
                for (let i = 0; i < instanceIds.length; i += SQLITE_IN_CHUNK) {
                    const slice = instanceIds.slice(i, i + SQLITE_IN_CHUNK);
                    const rows = this.db.prepare(
                        `SELECT id, kind, rarity, wear, stat_trak, kills, locked FROM weapon_instances
                         WHERE owner=? AND id IN (${slice.map(() => "?").join(",")})`,
                    ).all(owner, ...slice);
                    for (const row of rows) {
                        const id = String(row.id);
                        const kind = String(row.kind);
                        if (!isInscribableWeapon(kind) || WEAPON_BY_ID[kind].exclusive !== "case") {
                            throw new AccountError("badRequest");
                        }
                        if (Number(row.locked)) throw new AccountError("locked");
                        if (used.instances.has(id)) throw new AccountError("inUse");
                        byId.set(id, {
                            id,
                            kind,
                            rarity: Number(row.rarity) as Rarity,
                            wear: clampWear(Number(row.wear)),
                            statTrak: Boolean(row.stat_trak),
                            kills: Number(row.kills),
                        });
                    }
                }
                if (byId.size !== instanceIds.length) throw new AccountError("item");
                for (const id of instanceIds) resolvedInstances.push(byId.get(id)!);
            }

            const totalAttempted =
                resolvedStacks.reduce((sum, s) => sum + s.count, 0) + resolvedInstances.length;
            const keepDetailedResults = !hasBatch && totalAttempted <= 10;

            let totalSucceeded = 0;
            let totalLost = 0;
            let totalKept = 0;
            const variantTotals: Partial<Record<CircuitVariant, number>> = {};
            const results: InscribeResultItem[] = [];

            // Execute regular stack rolls with aggregated DB writes per (kind, rarity, variant).
            for (const stack of resolvedStacks) {
                let consumed = 0;
                const circuitCounts = new Map<CircuitVariant | undefined, number>();
                for (let i = 0; i < stack.count; i++) {
                    const rolled = rollInscription(stack.rarity, this.warpRng);
                    if (rolled.success) {
                        consumed++;
                        totalSucceeded++;
                        circuitCounts.set(rolled.variant, (circuitCounts.get(rolled.variant) ?? 0) + 1);
                        if (rolled.variant) variantTotals[rolled.variant] = (variantTotals[rolled.variant] ?? 0) + 1;
                        if (keepDetailedResults) {
                            results.push({
                                kind: stack.kind,
                                rarity: stack.rarity,
                                limited: false,
                                success: true,
                                lost: false,
                                ...(rolled.variant !== undefined ? { variant: rolled.variant } : {}),
                            });
                        }
                    } else if (rolled.lost) {
                        consumed++;
                        totalLost++;
                        if (keepDetailedResults) {
                            results.push({ kind: stack.kind, rarity: stack.rarity, limited: false, success: false, lost: true });
                        }
                    } else {
                        totalKept++;
                        if (keepDetailedResults) {
                            results.push({ kind: stack.kind, rarity: stack.rarity, limited: false, success: false, lost: false });
                        }
                    }
                }
                if (consumed > 0) this.takeBarrels(owner, stack.kind, stack.rarity, consumed);
                for (const [variant, qty] of circuitCounts) {
                    this.addCircuits(owner, stack.kind, stack.rarity, variant, qty);
                }
            }

            // Execute limited instance rolls.
            const deleteInstanceIds: string[] = [];
            const insertCircuitInst = this.db.prepare(
                `INSERT INTO circuit_instances (id, owner, kind, variant, wear, stat_trak, kills, barrel, created)
                 VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
            );
            let singleLimitedHistory: Record<string, unknown> | null = null;
            for (const inst of resolvedInstances) {
                const rolled = rollInscription(inst.rarity, this.warpRng);
                let circuitId: string | undefined;
                if (rolled.success) {
                    circuitId = this.random(16).toString("hex");
                    deleteInstanceIds.push(inst.id);
                    insertCircuitInst.run(
                        circuitId, owner, inst.kind, variantToCode(rolled.variant),
                        inst.wear, inst.statTrak ? 1 : 0, inst.kills, now,
                    );
                    totalSucceeded++;
                    if (rolled.variant) variantTotals[rolled.variant] = (variantTotals[rolled.variant] ?? 0) + 1;
                } else if (rolled.lost) {
                    deleteInstanceIds.push(inst.id);
                    totalLost++;
                } else {
                    totalKept++;
                }
                if (keepDetailedResults) {
                    results.push({
                        kind: inst.kind,
                        rarity: inst.rarity,
                        limited: true,
                        success: rolled.success,
                        lost: rolled.lost,
                        ...(rolled.variant !== undefined ? { variant: rolled.variant } : {}),
                        ...(circuitId !== undefined ? { circuitId } : {}),
                        wear: inst.wear,
                        statTrak: inst.statTrak,
                        kills: inst.kills,
                    });
                }
                if (resolvedStacks.length === 0 && resolvedInstances.length === 1) {
                    singleLimitedHistory = {
                        limited: true,
                        sourceId: inst.id,
                        ...(circuitId !== undefined ? { circuitId } : {}),
                        kind: inst.kind,
                        rarity: inst.rarity,
                        attempted: 1,
                        succeeded: rolled.success ? 1 : 0,
                        lost: !rolled.success && rolled.lost ? 1 : 0,
                        kept: !rolled.success && !rolled.lost ? 1 : 0,
                        ...(rolled.variant !== undefined ? { variant: rolled.variant } : {}),
                        wear: inst.wear,
                        statTrak: inst.statTrak,
                        kills: inst.kills,
                    };
                }
            }
            for (let i = 0; i < deleteInstanceIds.length; i += SQLITE_IN_CHUNK) {
                const slice = deleteInstanceIds.slice(i, i + SQLITE_IN_CHUNK);
                this.db.prepare(
                    `DELETE FROM weapon_instances WHERE owner=? AND id IN (${slice.map(() => "?").join(",")})`,
                ).run(owner, ...slice);
            }

            const hasVariants = Object.keys(variantTotals).length > 0;
            const summary: InscribeSummary = {
                attempted: totalAttempted,
                succeeded: totalSucceeded,
                lost: totalLost,
                kept: totalKept,
                ...(hasVariants ? { variants: variantTotals } : {}),
            };

            if (singleLimitedHistory) {
                this.recordEtchHistory(owner, "inscribe", singleLimitedHistory, now);
            } else if (resolvedStacks.length === 1 && resolvedInstances.length === 0) {
                this.recordEtchHistory(owner, "inscribe", {
                    limited: false,
                    kind: resolvedStacks[0].kind,
                    rarity: resolvedStacks[0].rarity,
                    attempted: summary.attempted,
                    succeeded: summary.succeeded,
                    lost: summary.lost,
                    kept: summary.kept,
                    ...(hasVariants ? { variantCounts: variantTotals } : {}),
                }, now);
            } else {
                this.recordEtchHistory(owner, "inscribe", {
                    batch: true,
                    kinds: resolvedStacks.length + resolvedInstances.length,
                    stackCount: resolvedStacks.length,
                    limitedCount: resolvedInstances.length,
                    attempted: summary.attempted,
                    succeeded: summary.succeeded,
                    lost: summary.lost,
                    kept: summary.kept,
                    ...(hasVariants ? { variantCounts: variantTotals } : {}),
                }, now);
            }

            return { account: this.snapshot(owner), results, summary };
        });
    }

    /** Atomically swaps a programmable barrel's program with circuit inventory, enforcing capacity and authoritative wear. */
    programSave(
        key: string,
        id: string,
        programRaw: unknown,
    ): { account: Account; barrel: OwnedEtchedBarrel } {
        return this.transaction(() => {
            const owner = this.owner(key);
            const row = this.db.prepare(
                "SELECT quality, stats, pending_stats, program, locked, created FROM etched_barrels WHERE id=? AND owner=?",
            ).get(id, owner);
            if (!row) throw new AccountError("item");
            if (!Array.isArray(programRaw) || programRaw.length > ETCHED_MAX_PROGRAM_LENGTH) {
                throw new AccountError("badRequest");
            }

            const seenInstances = new Set<string>();
            const parsed: ProgramEntry[] = [];
            for (const rawEntry of programRaw) {
                if (validateProgramEntry(rawEntry) !== null) throw new AccountError("badRequest");
                const entry = rawEntry as ProgramEntry;
                if ("circuit" in entry) {
                    parsed.push({ circuit: entry.circuit });
                    continue;
                }
                const isLimited = WEAPON_BY_ID[entry.barrel].exclusive === "case";
                if (isLimited) {
                    if (entry.rarity !== CASE_SUPER_RARITY || !entry.instance || seenInstances.has(entry.instance)) {
                        throw new AccountError("badRequest");
                    }
                    seenInstances.add(entry.instance);
                    parsed.push({
                        barrel: entry.barrel,
                        rarity: CASE_SUPER_RARITY,
                        ...(entry.variant !== undefined ? { variant: entry.variant } : {}),
                        instance: entry.instance,
                    });
                } else {
                    if (entry.instance !== undefined || entry.wear !== undefined) {
                        throw new AccountError("badRequest");
                    }
                    parsed.push({
                        barrel: entry.barrel,
                        rarity: entry.rarity,
                        ...(entry.variant !== undefined ? { variant: entry.variant } : {}),
                    });
                }
            }

            const stats = JSON.parse(String(row.stats)) as EtchedStats;
            if (programFP(parsed) > stats.capacity) {
                throw new AccountError("capacityExceeded");
            }

            const oldProgram = JSON.parse(String(row.program)) as ProgramEntry[];
            this.returnBarrelProgramToInventory(owner, id, oldProgram);

            const finalProgram: ProgramEntry[] = [];
            const readInstance = this.db.prepare(
                "SELECT id, kind, variant, wear, barrel FROM circuit_instances WHERE id=? AND owner=?",
            );
            const mountInstance = this.db.prepare(
                "UPDATE circuit_instances SET barrel=? WHERE id=? AND owner=? AND barrel IS NULL",
            );
            for (const entry of parsed) {
                if ("circuit" in entry) {
                    finalProgram.push(entry);
                    continue;
                }
                if (entry.instance) {
                    const inst = readInstance.get(entry.instance, owner);
                    if (!inst) throw new AccountError("item");
                    if (inst.barrel !== null && inst.barrel !== undefined) throw new AccountError("inUse");
                    const dbVariant = codeToVariant(Number(inst.variant));
                    if (String(inst.kind) !== entry.barrel || dbVariant !== entry.variant) {
                        throw new AccountError("badRequest");
                    }
                    if (!mountInstance.run(id, entry.instance, owner).changes) throw new AccountError("inUse");
                    finalProgram.push({
                        barrel: entry.barrel,
                        rarity: CASE_SUPER_RARITY,
                        ...(dbVariant !== undefined ? { variant: dbVariant } : {}),
                        instance: String(inst.id),
                        wear: clampWear(Number(inst.wear)),
                    });
                } else {
                    this.takeCircuits(owner, entry.barrel, entry.rarity, entry.variant, 1);
                    finalProgram.push(entry);
                }
            }

            this.db.prepare("UPDATE etched_barrels SET program=? WHERE id=? AND owner=?")
                .run(JSON.stringify(finalProgram), id, owner);

            const pendingStats = parsePendingStatsCell(row.pending_stats);
            const barrel: OwnedEtchedBarrel = {
                id,
                quality: Number(row.quality) as EtchQuality,
                stats,
                program: finalProgram,
                locked: Boolean(row.locked),
                createdAt: Number(row.created),
                ...(pendingStats ? { pendingStats } : {}),
            };
            return { account: this.snapshot(owner), barrel };
        });
    }

    /** Returns recent programmable barrel history entries (etch, reforge, merge, dismantle, inscribe). */
    etchHistory(key: string, limitRaw?: unknown): EtchHistoryEntry[] {
        return this.transaction(() => {
            const owner = this.owner(key);
            const limit = typeof limitRaw === "number" && Number.isFinite(limitRaw)
                ? Math.max(1, Math.min(200, Math.trunc(limitRaw)))
                : 60;
            const rows = this.db.prepare(
                "SELECT action, detail, time FROM etch_history WHERE owner=? ORDER BY id DESC LIMIT ?",
            ).all(owner, limit);
            return rows.map((r) => ({
                action: String(r.action),
                detail: JSON.parse(String(r.detail)) as Record<string, unknown>,
                time: Number(r.time),
            }));
        }, false);
    }
}
