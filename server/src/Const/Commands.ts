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

import Client from "../Client"
import { AccessLevel } from "../config";

import ObjectEntity from "../Entity/Object";
import LivingEntity from "../Entity/Live";

import AbstractBoss from "../Entity/Boss/AbstractBoss";
import Defender from "../Entity/Boss/Defender";
import FallenBooster from "../Entity/Boss/FallenBooster";
import FallenOverlord from "../Entity/Boss/FallenOverlord";
import Guardian from "../Entity/Boss/Guardian";
import Summoner from "../Entity/Boss/Summoner";

import ArenaCloser from "../Entity/Misc/ArenaCloser";
import FallenAC from "../Entity/Misc/Boss/FallenAC";
import FallenSpike from "../Entity/Misc/Boss/FallenSpike";
import FallenMegaTrapper from "../Entity/Misc/Boss/FallenMegaTrapper";

import Mothership from "../Entity/Misc/Mothership";
import Dominator from "../Entity/Misc/Dominator";

import AbstractShape from "../Entity/Shape/AbstractShape";
import Crasher from "../Entity/Shape/Crasher";
import Pentagon from "../Entity/Shape/Pentagon";
import Square from "../Entity/Shape/Square";
import Triangle from "../Entity/Shape/Triangle";

import AutoTurret from "../Entity/Tank/AutoTurret";
import Bullet from "../Entity/Tank/Projectile/Bullet";
import TankBody from "../Entity/Tank/TankBody";
import SandboxArena from "../Gamemodes/Sandbox";
import { TUNE_RATE } from "../coretank/sandbox/Tuning";

import { TeamEntity } from "../Entity/Misc/TeamEntity";
import { AIState } from "../Entity/AI";
import { Entity, EntityStateFlags } from "../Native/Entity";
import { AccountError, type AdminGiveItem, type AdminGiveResult } from "../accounts/store";
import { pickRandom } from "../secureRandom";
import { saveToVLog } from "../util";
import { ClientBound, Stat, StatCount, PhysicsFlags, StyleFlags, Tank } from "./Enums";
import type { Fields } from "../expedition/Fields";
import { EXPEDITION, mobRadius, type Species } from "../../../shared/src/catalog/expedition";
import { TRAINING } from "../../../shared/src/expedition";
import { getTankByName } from "./TankDefinitions";
import {
    CASE_SUPER_RARITY,
    CHAPTERS,
    type ChapterId,
    CORES,
    CORE_BY_ID,
    EFFECT_BY_ID,
    RARITIES,
    SANDBOX_DUMMY_DEFENSE_MAX,
    SANDBOX_DUMMY_DEFENSE_MIN,
    SANDBOX_DUMMY_MAX_COUNT,
    SANDBOX_DUMMY_SPAWN_DIST,
    SANDBOX_SHAPES_BATCH_MAX,
    SANDBOX_SHAPES_ROOM_MAX,
    SERVER_NOTIFICATION_IDS,
    WEAPONS,
    WEAPON_BY_ID,
    type CoreId,
    type DummyMoveMode,
    type EffectId,
    type Rarity,
    type WeaponId,
} from "../../../shared/src";

const RELATIVE_POS_REGEX = new RegExp(/~(-?\d+)?/);

export const enum CommandID {
    gameSetTank = "game_set_tank",
    gameSetLevel = "game_set_level",
    expeditionStatus = "expedition_status",
    grantXp = "grant_xp",
    giveBarrel = "give_barrel",
    give = "give",
    gameSetScore = "game_set_score",
    gameSetStat = "game_set_stat",
    gameSetStatMax = "game_set_stat_max",
    gameAddUpgradePoints = "game_add_upgrade_points",
    gameTeleport = "game_teleport",
    gameClaim = "game_claim",
    gameGodmode = "game_godmode",
    gameAnnounce = "game_announce",
    gameGoldenName = "game_golden_name",
    gameNeutral = "game_neutral",
    adminSummon = "admin_summon",
    adminStory = "admin_story",
    adminKillAll = "admin_kill_all",
    adminKillEntity = "admin_kill_entity",
    adminCloseArena = "admin_close_arena",
    sandboxEffect = "sandbox_effect",
    sandboxDamage = "sandbox_damage",
    ctGod = "ct_god",
    ctNocd = "ct_nocd",
    ctClear = "ct_clear",
    ctShapes = "ct_shapes",
    ctRespawn = "ct_respawn",
    ctDummy = "ct_dummy",
    ctMeter = "ct_meter",
    ctTune = "ct_tune",
    trainingMeter = "training_meter",
    chatMute = "chat_mute",
    chatUnmute = "chat_unmute"
}

export interface CommandDefinition {
    id: CommandID,
    usage?: string,
    description?: string,
    permissionLevel: AccessLevel,
    isCheat: boolean
}

export interface StructuredCommandReply {
    readonly id: string;
    readonly params?: Readonly<Record<string, unknown>>;
    readonly color?: number;
    readonly durationMs?: number;
}

export interface CommandCallback {
    (client: Client, ...args: string[]): string | StructuredCommandReply | void
}

export const commandDefinitions = {
    game_set_tank: {
        id: CommandID.gameSetTank,
        usage: "[tank]",
        description: "Changes your tank to the given class",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: true
    },
    game_set_level: {
        id: CommandID.gameSetLevel,
        usage: "[level]",
        description: "Changes your level to the given integer",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: true
    },
    expedition_status: {
        id: CommandID.expeditionStatus, usage: "", description: "Show zone status",
        permissionLevel: AccessLevel.FullAccess, isCheat: false
    },
    grant_xp: {
        id: CommandID.grantXp, usage: "<unit id> <xp>", description: "Grant XP to a core unit",
        permissionLevel: AccessLevel.FullAccess, isCheat: true
    },
    give_barrel: {
        id: CommandID.giveBarrel, usage: "<weapon id> <rarity> [count]", description: "Add barrels to your own account (up to 100 at a time)",
        permissionLevel: AccessLevel.FullAccess, isCheat: false
    },
    give: {
        id: CommandID.give,
        usage: "<name|#id> <weapon|random.weapon> <rarity|random> [count] | <core|random.core> [count] | alloy|essence <count>",
        description: "Grant barrels, cores, Alloy, or Essence to a player in this room (1–100 items, or 1–100,000,000 Alloy/Essence)",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: false
    },
    game_set_score: {
        id: CommandID.gameSetScore,
        usage: "[score]",
        description: "Changes your score to the given integer",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: true
    },
    game_set_stat: {
        id: CommandID.gameSetStat,
        usage: "[stat num] [points]",
        description: "Set the value of the given attribute. Values can be greater than the maximum capacity. [stat num] is equivalent to the number that appears in the UI",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: true
    },
    game_set_stat_max: {
        id: CommandID.gameSetStatMax,
        usage: "[stat num] [max]",
        description: "Sets the max value of the given attribute. [stat num] is equivalent to the number that appears in the UI",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: true
    },
    game_add_upgrade_points: {
        id: CommandID.gameAddUpgradePoints,
        usage: "[points]",
        description: "Adds upgrade points",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: true
    },
    game_teleport: {
        id: CommandID.gameTeleport,
        usage: "[x] [y]",
        description: "Teleports you to the given position",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: true
    },
    game_claim: {
        id: CommandID.gameClaim,
        usage: "[entityName]",
        description: "Attempts claiming an entity of the given type",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: false
    },
    game_godmode: {
        id: CommandID.gameGodmode,
        usage: "[?value]",
        description: "Toggles godmode.",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: true
    },
    game_announce: {
        id: CommandID.gameAnnounce,
        usage: "[message] [?color] [?time] [?id]",
        description: "Announce a message to the current game server. Example usage: 'Hello World' 0xFF0000 3000 msgId",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: false
    },
    game_golden_name: {
        id: CommandID.gameGoldenName,
        description: "Toggles the golden nickname color that appears upon using cheats",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: false
    },
    game_neutral: {
        id: CommandID.gameNeutral,
        description: "Sets your tank's team to the neutral team",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: false
    },
    admin_summon: {
        id: CommandID.adminSummon,
        usage: "[entityName] [?count] [?x] [?y]",
        description: "Spawns entities at the given coordinates; in an Expedition zone a mob, with its rarity (0-7) as the count",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: false
    },
    admin_story: {
        id: CommandID.adminStory,
        usage: "[chapter] [steps]",
        description: "Set the number of completed steps in one of your chapters without granting Alloy or XP",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: false
    },
    admin_kill_all: {
        id: CommandID.adminKillAll,
        description: "Kills all living entities in the arena",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: false
    },
    admin_kill_entity: {
        id: CommandID.adminKillEntity,
        usage: "[entityName]",
        description: "Kills all entities of the given type (might include self)",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: false
    },
    admin_close_arena: {
        id: CommandID.adminCloseArena,
        description: "Closes the current arena",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: false
    },
    sandbox_effect: {
        id: CommandID.sandboxEffect,
        usage: "[self|target|cursor|id|name] [effectId|clear] [?durationSec] [?amount]",
        description: "Apply or clear any CoreTank status effect (Sandbox only)",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: false
    },
    sandbox_damage: {
        id: CommandID.sandboxDamage,
        usage: "[self|target|cursor|id|name] [amount] [?executeThreshold]",
        description: "Deal deterministic test damage to a living unit (Sandbox only)",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: false
    },
    ct_god: {
        id: CommandID.ctGod,
        usage: "[?on|off]",
        description: "Toggle Sandbox god mode (0 damage & debuff immune, still knocked back)",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: false
    },
    ct_nocd: {
        id: CommandID.ctNocd,
        usage: "[?on|off]",
        description: "Toggle Sandbox no-cooldown mode for active & passive skills",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: false
    },
    ct_clear: {
        id: CommandID.ctClear,
        usage: "",
        description: "Clear all status effects on self without resetting passive accumulators",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: false
    },
    ct_shapes: {
        id: CommandID.ctShapes,
        usage: "[count|clear]",
        description: "Spawn shapes around you (max 50/call, 200/room) or clear all shapes",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: false
    },
    ct_respawn: {
        id: CommandID.ctRespawn,
        usage: "",
        description: "Respawn immediately at your last death location (Sandbox only)",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: false
    },
    ct_dummy: {
        id: CommandID.ctDummy,
        usage: "[?defense] [?static|strafe|orbit] [?fx|nofx] [?rarity] | clear",
        description: "Spawn a dummy (rarity 0–7, default 6; max 8/room) or clear all dummies (Sandbox only)",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: false
    },
    chat_mute: {
        id: CommandID.chatMute, usage: "<id|name> [minutes]", description: "Mute a player (default 10 minutes)",
        permissionLevel: AccessLevel.FullAccess, isCheat: false
    },
    chat_unmute: {
        id: CommandID.chatUnmute, usage: "<id|name>", description: "Unmute a player",
        permissionLevel: AccessLevel.FullAccess, isCheat: false
    },
    ct_tune: {
        id: CommandID.ctTune,
        usage: "set <weapon> <key> <factor> | reset [weapon] [key] | undo",
        description: "Tune weapons in all Sandbox rooms",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: false
    },
    ct_meter: {
        id: CommandID.ctMeter,
        usage: "[on|off]",
        description: "Open and reset the personal damage meter (on) or close it (off) (Sandbox only)",
        permissionLevel: AccessLevel.FullAccess,
        isCheat: false
    },
    training_meter: {
        id: CommandID.trainingMeter,
        usage: "reset|close",
        description: "Reset or close the Expedition training dummy damage meter",
        permissionLevel: AccessLevel.PublicAccess,
        isCheat: false
    }
} as Record<CommandID, CommandDefinition>

const GIVE_ITEM_MAX = 100;
const GIVE_CURRENCY_MAX = 100_000_000;
const GIVE_SUMMARY_LIMIT = 8;
const RANDOM_GIVE_WEAPONS = WEAPONS.filter(w => w.exclusive !== "case");
const WEAPON_ORDER = new Map<WeaponId, number>(WEAPONS.map((w, i) => [w.id, i]));
const CORE_ORDER = new Map<CoreId, number>(CORES.map((c, i) => [c.id, i]));

const plain = (s: string | number) => String(s).replace(/\s/g, "").toLowerCase();
const normalizeSimilar = (s: string) => plain(s).replace(/。/g, ".");
const isRandomKeyword = (s: string) => {
    const n = plain(s);
    return n === "random" || n === "随机";
};

/** By id or by name in either language. */
const named = <T extends { id: string | number; name: { en: string; zh: string } }>(all: readonly T[], text: string) =>
    all.find(({ id, name }) => [id, name.en, name.zh].some(n => plain(n) === plain(text)));

/** Optimal string alignment distance capped at `maxDist` (early-exits when exceeded). */
function editDistance(aStr: string, bStr: string, maxDist = 2): number {
    const a = Array.from(aStr), b = Array.from(bStr);
    const m = a.length, n = b.length;
    if (Math.abs(m - n) > maxDist) return maxDist + 1;
    if (m === 0) return n;
    if (n === 0) return m;
    let prev2 = new Array<number>(n + 1).fill(0);
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    let curr = new Array<number>(n + 1).fill(0);
    for (let i = 1; i <= m; i++) {
        curr[0] = i;
        let rowMin = curr[0];
        for (let j = 1; j <= n; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            let best = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
                best = Math.min(best, prev2[j - 2] + 1);
            }
            curr[j] = best;
            if (best < rowMin) rowMin = best;
        }
        if (rowMin > maxDist) return maxDist + 1;
        const tmp = prev2;
        prev2 = prev;
        prev = curr;
        curr = tmp;
    }
    return prev[n];
}

/** Shared fuzzy matcher for give items and command names (containment first, then edit distance <= maxDistance). */
function findSimilar<T>(
    query: string,
    entries: readonly { readonly value: T; readonly names: readonly string[] }[],
    limit: number,
    maxDistance = 2,
): T[] {
    const q = normalizeSimilar(query);
    if (!q) return [];
    const qLen = Array.from(q).length;
    const hits: { value: T; tier: number; sub: number; diff: number; order: number }[] = [];
    for (let idx = 0; idx < entries.length; idx++) {
        const entry = entries[idx];
        let best: { tier: number; sub: number; diff: number } | null = null;
        for (const rawName of entry.names) {
            const n = normalizeSimilar(rawName);
            if (!n) continue;
            const nLen = Array.from(n).length;
            let cand: { tier: number; sub: number; diff: number } | null = null;
            if (n.includes(q) || q.includes(n)) {
                const sub = n.startsWith(q) ? 0 : q.startsWith(n) ? 1 : 2;
                cand = { tier: 0, sub, diff: Math.abs(nLen - qLen) };
            } else {
                const d = editDistance(q, n, maxDistance);
                if (d <= maxDistance && d < Math.max(qLen, nLen)) {
                    cand = { tier: 1, sub: d, diff: Math.abs(nLen - qLen) };
                }
            }
            if (
                cand &&
                (!best ||
                    cand.tier < best.tier ||
                    (cand.tier === best.tier && (cand.sub < best.sub || (cand.sub === best.sub && cand.diff < best.diff))))
            ) {
                best = cand;
            }
        }
        if (best) hits.push({ value: entry.value, ...best, order: idx });
    }
    hits.sort((a, b) => a.tier - b.tier || a.sub - b.sub || a.diff - b.diff || a.order - b.order);
    return hits.slice(0, limit).map((h) => h.value);
}

type GiveSuggestion =
    | { readonly t: "w"; readonly id: WeaponId }
    | { readonly t: "c"; readonly id: CoreId }
    | { readonly t: "k"; readonly id: "alloy" | "essence" | "random_weapon" | "random_core" };

const GIVE_SUGGESTION_ENTRIES: readonly { readonly value: GiveSuggestion; readonly names: readonly string[] }[] = [
    { value: { t: "k", id: "alloy" }, names: ["合金", "alloy"] },
    { value: { t: "k", id: "essence" }, names: ["源质", "essence"] },
    {
        value: { t: "k", id: "random_weapon" },
        names: [
            "random.武器", "random.炮管", "random.weapon", "random.barrel",
            "随机.武器", "随机.炮管", "随机.weapon", "随机.barrel",
        ],
    },
    {
        value: { t: "k", id: "random_core" },
        names: ["random.核心", "random.core", "随机.核心", "随机.core"],
    },
    ...WEAPONS.map((w) => ({ value: { t: "w" as const, id: w.id }, names: [w.id, w.name.en, w.name.zh] })),
    ...CORES.map((c) => ({ value: { t: "c" as const, id: c.id }, names: [c.id, c.name.en, c.name.zh] })),
];

type GiveWireItem =
    | { readonly t: "b"; readonly kind: WeaponId; readonly rarity: Rarity; readonly count: number }
    | {
          readonly t: "c";
          readonly core: CoreId;
          readonly count: number;
          readonly unlocked?: true;
          readonly temperTo?: number;
          readonly alloy?: number;
          readonly essence?: number;
      }
    | { readonly t: "a"; readonly amount: number }
    | { readonly t: "e"; readonly amount: number };

const parseGiveCount = (raw: string, max: number): number | null => {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const n = Number(trimmed);
    return Number.isSafeInteger(n) && n >= 1 && n <= max ? n : null;
};

function summarizeGiveResult(res: AdminGiveResult): { items: GiveWireItem[]; more: number; log: string } {
    const barrels = [...res.barrels].sort(
        (a, b) => b.rarity - a.rarity || b.count - a.count || (WEAPON_ORDER.get(a.kind) ?? 0) - (WEAPON_ORDER.get(b.kind) ?? 0),
    );
    const cores = [...res.cores].sort((a, b) => {
        const ca = CORE_BY_ID[a.core], cb = CORE_BY_ID[b.core];
        return (
            cb.tier - ca.tier ||
            (cb.pool === "limited" ? 1 : 0) - (ca.pool === "limited" ? 1 : 0) ||
            b.count - a.count ||
            (CORE_ORDER.get(a.core) ?? 0) - (CORE_ORDER.get(b.core) ?? 0)
        );
    });
    const all: GiveWireItem[] = [
        ...barrels.map((b): GiveWireItem => ({ t: "b", kind: b.kind, rarity: b.rarity, count: b.count })),
        ...cores.map((c): GiveWireItem => ({
            t: "c",
            core: c.core,
            count: c.count,
            ...(c.unlocked ? { unlocked: true as const } : {}),
            ...(c.temperTo !== undefined ? { temperTo: c.temperTo } : {}),
            ...(c.refundAlloy > 0 ? { alloy: c.refundAlloy } : {}),
            ...(c.refundEssence > 0 ? { essence: c.refundEssence } : {}),
        })),
        ...(res.alloy > 0 ? [{ t: "a" as const, amount: res.alloy }] : []),
        ...(res.essence > 0 ? [{ t: "e" as const, amount: res.essence }] : []),
    ];
    const logParts: string[] = [
        ...barrels.map((b) => `${b.count} ${RARITIES[b.rarity].name.en} ${WEAPON_BY_ID[b.kind].name.en}`),
        ...cores.map((c) => {
            const notes: string[] = [];
            if (c.unlocked) notes.push("unlocked");
            if (c.temperTo !== undefined) notes.push(`temper->${c.temperTo}`);
            if (c.refundAlloy > 0) notes.push(`overflow +${c.refundAlloy} alloy`);
            if (c.refundEssence > 0) notes.push(`overflow +${c.refundEssence} essence`);
            return `${c.count} ${CORE_BY_ID[c.core].name.en} (${notes.join(", ")})`;
        }),
        ...(res.alloy > 0 ? [`${res.alloy} Alloy`] : []),
        ...(res.essence > 0 ? [`${res.essence} Essence`] : []),
    ];
    return {
        items: all.slice(0, GIVE_SUMMARY_LIMIT),
        more: Math.max(0, all.length - GIVE_SUMMARY_LIMIT),
        log: logParts.join(", "),
    };
}

export const commandCallbacks = {
    chat_mute: (client: Client, target: string, minutes = "10") => client.game.chat.moderate(target, Number(minutes)),
    expedition_status: (client: Client) => {
        const arena = client.game.arena;
        return "status" in arena && typeof arena.status === "function" ? arena.status() : "Join Fields first";
    },
    grant_xp: (client: Client, unit: string, xp: string) => {
        if (!client.accounts || !unit || !Number.isSafeInteger(Number(xp)) || Number(xp) <= 0) return "Invalid unit or XP";
        try { client.accounts.grantXp(unit, Number(xp)); }
        catch { return "Could not grant XP"; }
        return "XP granted";
    },
    give_barrel: (client: Client, kind: string, rarityArg = "", countArg = "1") => {
        const rarity = named(RARITIES, rarityArg), weapon = named(WEAPONS, kind ?? ""), count = Number(countArg);
        if (!weapon) return `Unknown weapon. One of: ${WEAPONS.map(({ id }) => id).join(", ")}`;
        if (!rarity) return "Unknown rarity: 0 to 7, or its name";
        if (weapon.exclusive === "case" && rarity.id !== CASE_SUPER_RARITY) {
            return `${weapon.name.en} is a limited weapon and only allows Super (7)`;
        }
        if (!Number.isInteger(count) || count < 1 || count > GIVE_ITEM_MAX) return "Count must be 1 to 100";
        if (!client.accounts || !client.accountId) return "No account";
        client.accounts.give(client.accountId, [{ type: "barrel", kind: weapon.id, rarity: rarity.id, count }], "give_barrel");
        client.game.arena.refreshGear(client);
        return `Added ${count} ${rarity.name.en} ${weapon.name.en}`;
    },
    give: (client: Client, ...args: string[]) => {
        const id = SERVER_NOTIFICATION_IDS.GIVE_RESULT;
        const reply = (result: string, params = {}) =>
            ({ id, params: { result, ...params }, color: result === "given" ? 0x00FFA0 : 0xffaa33, durationMs: 12000 });
        if (args.length < 2 || !args[0].trim() || !args[1].trim()) return reply("usage", { kind: "all" });

        const [target, itemArg] = args;
        const normItem = plain(itemArg);
        type ParsedItem =
            | { kind: "alloy" }
            | { kind: "essence" }
            | { kind: "random_weapon" }
            | { kind: "random_core" }
            | { kind: "weapon"; weapon: (typeof WEAPONS)[number] }
            | { kind: "core"; core: (typeof CORES)[number] };

        let parsed: ParsedItem | null = null;
        if (normItem === "合金" || normItem === "alloy") {
            parsed = { kind: "alloy" };
        } else if (normItem === "源质" || normItem === "essence") {
            parsed = { kind: "essence" };
        } else {
            const randMatch = /^(random|随机)[.。](.*)$/.exec(normItem);
            if (randMatch) {
                const cat = randMatch[2];
                if (cat === "武器" || cat === "炮管" || cat === "weapon" || cat === "barrel") {
                    parsed = { kind: "random_weapon" };
                } else if (cat === "核心" || cat === "core") {
                    parsed = { kind: "random_core" };
                } else {
                    return reply("random_category", { text: itemArg });
                }
            } else {
                const weapon = named(WEAPONS, itemArg);
                if (weapon) parsed = { kind: "weapon", weapon };
                else {
                    const core = named(CORES, itemArg);
                    if (core) parsed = { kind: "core", core };
                }
            }
        }

        if (!parsed) {
            if (args.length > 4) return reply("extra");
            const similar = findSimilar(itemArg, GIVE_SUGGESTION_ENTRIES, 5);
            return reply("item", { text: itemArg, ...(similar.length ? { similar } : {}) });
        }

        const usageKind = parsed.kind === "weapon" && parsed.weapon.exclusive === "case" ? "case_weapon" : parsed.kind;
        const minArgs = parsed.kind === "core" || parsed.kind === "random_core" ? 2 : 3;
        const maxArgs = parsed.kind === "weapon" || parsed.kind === "random_weapon" ? 4 : 3;
        if (args.length < minArgs) return reply("usage", { kind: usageKind });
        if (args.length > maxArgs) return reply("extra", { kind: usageKind });

        let rarityId: Rarity | "random" | undefined;
        let count = 1;
        if (parsed.kind === "weapon" || parsed.kind === "random_weapon") {
            const rarityArg = args[2];
            const randomRarity = isRandomKeyword(rarityArg);
            const rarity = randomRarity ? undefined : named(RARITIES, rarityArg);
            if (parsed.kind === "weapon" && parsed.weapon.exclusive === "case") {
                if (rarity?.id !== CASE_SUPER_RARITY) {
                    return reply("case_super", { kind: parsed.weapon.id, text: rarityArg });
                }
                rarityId = CASE_SUPER_RARITY;
            } else {
                if (!randomRarity && !rarity) return reply("rarity", { text: rarityArg });
                rarityId = randomRarity ? "random" : rarity!.id;
            }
            if (args[3] !== undefined) {
                const n = parseGiveCount(args[3], GIVE_ITEM_MAX);
                if (n === null) return reply("count", { text: args[3], max: GIVE_ITEM_MAX });
                count = n;
            }
        } else if (parsed.kind === "core" || parsed.kind === "random_core") {
            if (args[2] !== undefined) {
                const n = parseGiveCount(args[2], GIVE_ITEM_MAX);
                if (n === null) return reply("count", { text: args[2], max: GIVE_ITEM_MAX });
                count = n;
            }
        } else {
            const n = parseGiveCount(args[2], GIVE_CURRENCY_MAX);
            if (n === null) return reply("count", { text: args[2], max: GIVE_CURRENCY_MAX });
            count = n;
        }

        const eye = client.camera?.cameraData.values ?? { cameraX: 0, cameraY: 0 };
        const players = [...client.game.clients].flatMap(peer => {
            if (!peer.accounts || !peer.accountId || !peer.camera || peer.terminated || !peer.lastSpawnName) return [];
            const { cameraX, cameraY, player } = peer.camera.cameraData.values;
            // The camera keeps its id when the tank is destroyed and spawns again.
            return [{ peer, id: peer.camera.id, name: (player as TankBody | null)?.nameData?.name ?? peer.lastSpawnName,
                distance: Math.round(Math.hypot(cameraX - eye.cameraX, cameraY - eye.cameraY)) }];
        }).sort((a, b) => a.distance - b.distance);
        const number = /^#?(\d+)$/.exec(target)?.[1];
        // Only a # is certain to mean an id: a player may have a number for a name.
        let found = target.startsWith("#") && number ? [] : players.filter(p => p.name.toLowerCase() === target.toLowerCase());
        if (!found.length && number) found = players.filter(p => p.id === Number(number));
        if (!found.length) return reply("missing", { name: target, names: players.slice(0, 10).map(p => p.name) });
        if (new Set(found.map(p => p.peer.accountId)).size > 1) {
            return reply("several", { name: target, players: found.slice(0, 10).map(({ id, name, distance }) => ({ id, name, distance })) });
        }

        const grantItems: AdminGiveItem[] = [];
        if (parsed.kind === "alloy") {
            grantItems.push({ type: "alloy", amount: count });
        } else if (parsed.kind === "essence") {
            grantItems.push({ type: "essence", amount: count });
        } else if (parsed.kind === "weapon") {
            if (rarityId === "random") {
                const counts = new Map<Rarity, number>();
                for (let i = 0; i < count; i++) {
                    const r = pickRandom(RARITIES).id;
                    counts.set(r, (counts.get(r) ?? 0) + 1);
                }
                for (const [r, n] of counts) grantItems.push({ type: "barrel", kind: parsed.weapon.id, rarity: r, count: n });
            } else {
                grantItems.push({ type: "barrel", kind: parsed.weapon.id, rarity: rarityId!, count });
            }
        } else if (parsed.kind === "random_weapon") {
            const counts = new Map<string, { kind: WeaponId; rarity: Rarity; count: number }>();
            for (let i = 0; i < count; i++) {
                const w = pickRandom(RANDOM_GIVE_WEAPONS).id;
                const r = rarityId === "random" ? pickRandom(RARITIES).id : rarityId!;
                const key = `${w}:${r}`;
                const prev = counts.get(key);
                if (prev) prev.count += 1;
                else counts.set(key, { kind: w, rarity: r, count: 1 });
            }
            for (const entry of counts.values()) grantItems.push({ type: "barrel", ...entry });
        } else if (parsed.kind === "core") {
            grantItems.push({ type: "core", core: parsed.core.id, count });
        } else {
            const counts = new Map<CoreId, number>();
            for (let i = 0; i < count; i++) {
                const c = pickRandom(CORES).id;
                counts.set(c, (counts.get(c) ?? 0) + 1);
            }
            for (const [c, n] of counts) grantItems.push({ type: "core", core: c, count: n });
        }

        const [{ peer, name }] = found;
        let result: AdminGiveResult;
        try {
            result = peer.accounts!.give(peer.accountId, grantItems, "admin");
        } catch (err) {
            console.warn("Giving items failed", err);
            if (err instanceof AccountError && err.message === "limit") return reply("overflow");
            return reply("failed");
        }
        peer.game.arena.refreshGear(peer);
        const summary = summarizeGiveResult(result);
        const wire = { items: summary.items, ...(summary.more > 0 ? { more: summary.more } : {}) };
        if (peer !== client) peer.notify(JSON.stringify({ result: "received", ...wire }), 0x00FFA0, 8000, id);
        saveToVLog(`${client.toString()} gave ${name} ${summary.log}`);
        const self = peer === client || peer.accountId === client.accountId;
        return reply("given", { name, ...wire, ...(self ? { self: true } : {}) });
    },
    chat_unmute: (client: Client, target: string) => client.game.chat.moderate(target, null),
    game_set_tank: (client: Client, tankNameArg: string) => {
        const tankDef = getTankByName(tankNameArg);
        const player = client.camera?.cameraData.player;
        if (!tankDef || !Entity.exists(player) || !TankBody.isTank(player)) return;
        if (tankDef.flags.devOnly && client.accessLevel !== AccessLevel.FullAccess) return;
        player.setTank(tankDef.id);
    },
    game_set_level: (client: Client, levelArg: string) => {
        const level = parseInt(levelArg);
        const player = client.camera?.cameraData.player;
        if (!isFinite(level) || !Entity.exists(player) || !TankBody.isTank(player)) return;
        client.camera?.setLevel(level);
    },
    game_set_score: (client: Client, scoreArg: string) => {
        const score = parseInt(scoreArg);
        const camera = client.camera;
        const cameraData = camera?.cameraData;
        const player = cameraData?.player;
        if (!isFinite(score) || score > Number.MAX_SAFE_INTEGER || score < Number.MIN_SAFE_INTEGER || !Entity.exists(player) || !TankBody.isTank(player) || !camera) return;
        camera.setScore(score);
    },
    game_set_stat_max: (client: Client, statIdArg: string, statMaxArg: string) => {
        const statId = StatCount - parseInt(statIdArg);
        const statMax = parseInt(statMaxArg);
        const camera = client.camera?.cameraData;
        const player = client.camera?.cameraData.player;
        if (statId < 0 || statId >= StatCount || !isFinite(statId) || !isFinite(statMax) || !Entity.exists(player) || !TankBody.isTank(player) || !camera) return;
        const clampedStatMax = Math.max(statMax, 0);
        camera.statLimits[statId as Stat] = clampedStatMax;
        camera.statLevels[statId as Stat] = Math.min(camera.statLevels[statId as Stat], clampedStatMax);
    },
    game_set_stat: (client: Client, statIdArg: string, statPointsArg: string) => {
        const statId = StatCount - parseInt(statIdArg);
        const statPoints = parseInt(statPointsArg);
        const camera = client.camera;
        const cameraData = camera?.cameraData;
        const player = camera?.cameraData.player;
        if (statId < 0 || statId >= StatCount || !isFinite(statId) || !isFinite(statPoints) || !Entity.exists(player) || !TankBody.isTank(player) || !camera) return;
        camera.setStat(statId as Stat, statPoints);
    },
    game_add_upgrade_points: (client: Client, pointsArg: string) => {
        const points = parseInt(pointsArg);
        const camera = client.camera;
        const cameraData = camera?.cameraData;
        const player = cameraData?.player;
        if (!isFinite(points) || points > Number.MAX_SAFE_INTEGER || points < Number.MIN_SAFE_INTEGER || !Entity.exists(player) || !TankBody.isTank(player) || !camera || !cameraData) return;
        cameraData.statsAvailable += points;
    },
    game_teleport: (client: Client, xArg: string, yArg: string) => {
        const player = client.camera?.cameraData.player;
        if (!Entity.exists(player) || !ObjectEntity.isObject(player)) return;

        if (!xArg || !yArg) return;

        const x = xArg.match(RELATIVE_POS_REGEX) ? player.positionData.x + parseInt(xArg.slice(1) || "0", 10) : parseInt(xArg, 10);
        const y = yArg.match(RELATIVE_POS_REGEX) ? player.positionData.y + parseInt(yArg.slice(1) || "0", 10) : parseInt(yArg, 10);
        
        if (!isFinite(x) || !isFinite(y)) return;

        if (TankBody.isTank(player)) player.blinkTo(x, y);
        else {
            player.positionData.x = x;
            player.positionData.y = y;
            player.setVelocity(0, 0);
        }
        if (LivingEntity.isLive(player)) {
            player.shieldProvider?.syncPositions();
        }
        player.entityState |= EntityStateFlags.needsCreate | EntityStateFlags.needsDelete;
    },
    game_claim: (client: Client, entityArg: string) => {
        const TEntity = new Map([
          ["ArenaCloser", ArenaCloser],
          ["Dominator", Dominator],
          ["Mothership", Mothership],
          ["Shape", AbstractShape],
          ["Boss", AbstractBoss],
          ["AutoTurret", AutoTurret]
        ] as [string, typeof ObjectEntity][]).get(entityArg)

        if (!TEntity || !client.camera?.game.entities.AIs.length) return;

        const AIs = Array.from(client.camera.game.entities.AIs);
        for (let i = 0; i < AIs.length; ++i) {
            if (!(AIs[i].owner instanceof TEntity) || AIs[i].state === AIState.possessed) continue;
            client.possess(AIs[i]);
            return;
        }
    },
    game_godmode: (client: Client, activeArg?: string) => {
        const player = client.camera?.cameraData.player;
        if (!Entity.exists(player) || !TankBody.isTank(player)) return;

        switch (activeArg) {
            case "on":
                player.setInvulnerability(true);
                break;
            case "off":
                player.setInvulnerability(false);
                break;
            default:
                player.setInvulnerability(!player.isInvulnerable);
                break;
        }

        const godmodeState = player.isInvulnerable ? "ON" : "OFF";
        return `God mode: ${godmodeState}`;
    },
    game_announce: (client: Client, message: string = "", color: string = "0x000000", time: string = "15000", id: string = "") => {
        const game = client.camera?.game
        if (!game) return;

        game.broadcast()
        .u8(ClientBound.Notification)
        .stringNT(message)
        .u32(parseInt(color))
        .float(parseInt(time))
        .stringNT(id).send();
    },
    game_golden_name: (client: Client) => {
        client.setHasCheated(!client.hasCheated());
    },
    game_neutral: (client: Client) => {
        const team = client.camera?.game.arena;
        const player = client.camera?.cameraData.values.player;

        if (!team || !player) return;
        if (!ObjectEntity.isObject(player)) return;
        
        TeamEntity.setTeam(team, player);
    },
    admin_story: (client: Client, name: string, value = "") => {
        const chapterId = Object.prototype.hasOwnProperty.call(CHAPTERS, name) ? name as ChapterId : undefined;
        const done = Number(value);
        const chapter = chapterId && CHAPTERS[chapterId];
        if (!chapterId || !chapter || !/^\d+$/.test(value) || done > chapter.steps.length) {
            return "Usage: admin_story [chapter] [steps]";
        }
        const arena = client.game.arena;
        if (!("setStorySteps" in arena)) return "Join an Expedition zone first";
        try {
            if (!(arena as Fields).setStorySteps(client, chapterId, done)) return "Story unavailable";
        } catch (err) {
            console.warn("Setting story progress failed", err);
            return "Could not set story progress";
        }
        return `${chapterId}: ${done} steps completed`;
    },
    admin_summon: (client: Client, entityArg: string, countArg?: string, xArg?: string, yArg?: string) => {
        const count = countArg ? parseInt(countArg) : 1;
        let x = parseInt(xArg || "0", 10);
        let y = parseInt(yArg || "0", 10);

        const player = client.camera?.cameraData.player;
        if (Entity.exists(player) && ObjectEntity.isObject(player)) {
            if (xArg && xArg.match(RELATIVE_POS_REGEX)) {
                x = player.positionData.x + parseInt(xArg.slice(1) || "0", 10);
            }
            if (yArg && yArg.match(RELATIVE_POS_REGEX)) {
                y = player.positionData.y + parseInt(yArg.slice(1) || "0", 10);
            }
        }

        const game = client.camera?.game;
        if (game && "spawnMob" in game.arena) {
            if (entityArg in EXPEDITION.species && count in EXPEDITION.hp) (game.arena as Fields).spawnMob(entityArg as Species, count, x, y);
            return;
        }
        const TEntity = new Map([
            ["Defender", Defender],
            ["Summoner", Summoner],
            ["Guardian", Guardian],
            ["FallenOverlord", FallenOverlord],
            ["FallenBooster", FallenBooster],
            ["FallenAC", FallenAC],
            ["FallenSpike", FallenSpike],
            ["FallenMegaTrapper", FallenMegaTrapper],
            ["ArenaCloser", ArenaCloser],
            ["Mothership", Mothership],
            ["Crasher", Crasher],
            ["Pentagon", Pentagon],
            ["Square", Square],
            ["Triangle", Triangle]
        ] as [string, typeof ObjectEntity][]).get(entityArg);

        if (!isFinite(count) || count < 0 || !game || !TEntity) return;
        if (game.arena instanceof SandboxArena && TEntity.prototype instanceof AbstractBoss) return "Boss spawning is disabled in this mode";

        for (let i = 0; i < count; ++i) {
            const boss = new TEntity(game);
            if (isFinite(x) && isFinite(y)) {
                boss.positionData.x = x;
                boss.positionData.y = y;
            }
        }
    },
    admin_kill_all: (client: Client) => {
        const game = client.camera?.game;
        if(!game) return;
        for (let id = 0; id <= game.entities.lastId; ++id) {
            const entity = game.entities.inner[id];
            if (
                Entity.exists(entity) &&
                LivingEntity.isLive(entity) &&
                !entity.isDummy() &&
                entity !== client.camera?.cameraData.player && 
                !(entity.physicsData.values.flags & PhysicsFlags.showsOnMap)
            ) entity.destroy();
        }
    },
    admin_close_arena: (client: Client) => {
        client?.camera?.game.arena.close();
    },
    admin_kill_entity: (client: Client, entityArg: string) => {
        const TEntity = new Map([
          ["ArenaCloser", ArenaCloser],
          ["Dominator", Dominator],
          ["Bullet", Bullet],
          ["Tank", TankBody],
          ["Shape", AbstractShape],
          ["Boss", AbstractBoss]
        ] as [string, typeof LivingEntity][]).get(entityArg);
        const game = client.camera?.game;
        if (!TEntity || !game) return;

        for (let id = 0; id <= game.entities.lastId; ++id) {
            const entity = game.entities.inner[id];
            if (Entity.exists(entity) && entity instanceof TEntity) entity.destroy();
        }
    },
    sandbox_effect: (
        client: Client,
        targetArg?: string,
        effectArg?: string,
        durationArg?: string,
        amountArg?: string
    ) => {
        const game = client.camera?.game;
        if (!game || !(game.arena instanceof SandboxArena)) {
            return "sandbox_effect is only available in Sandbox";
        }
        if (!targetArg || !effectArg) {
            return "Usage: sandbox_effect [self|target|cursor|id|name] [effectId|clear] [?durationSec] [?amount]";
        }

        const selfPlayer = client.camera?.cameraData.values.player;
        const selfLive = Entity.exists(selfPlayer) && LivingEntity.isLive(selfPlayer) ? selfPlayer : null;

        let target: LivingEntity | null = null;
        let targetLabel = targetArg;
        const normTarget = targetArg.toLowerCase();

        if (normTarget === "self" || normTarget === "me") {
            target = selfLive;
            targetLabel = "self";
        } else if (normTarget === "target" || normTarget === "nearest" || normTarget === "cursor" || normTarget === "mouse") {
            const refX =
                normTarget === "cursor" || normTarget === "mouse"
                    ? client.inputs.mouse.x
                    : (selfLive?.positionData.values.x ?? client.camera?.cameraData.values.cameraX ?? 0);
            const refY =
                normTarget === "cursor" || normTarget === "mouse"
                    ? client.inputs.mouse.y
                    : (selfLive?.positionData.values.y ?? client.camera?.cameraData.values.cameraY ?? 0);

            let bestTank: LivingEntity | null = null;
            let bestTankDist = Infinity;
            let bestAny: LivingEntity | null = null;
            let bestAnyDist = Infinity;

            for (let id = 0; id <= game.entities.lastId; ++id) {
                const ent = game.entities.inner[id];
                if (!Entity.exists(ent) || !LivingEntity.isLive(ent) || ent.isChild || ent.deletionAnimation) continue;
                if (ent === selfLive) continue;
                if (ent.isProjectile()) continue;
                const dx = ent.positionData.values.x - refX;
                const dy = ent.positionData.values.y - refY;
                const dist = dx * dx + dy * dy;
                if (TankBody.isTank(ent)) {
                    if (dist < bestTankDist) {
                        bestTankDist = dist;
                        bestTank = ent;
                    }
                } else if (dist < bestAnyDist) {
                    bestAnyDist = dist;
                    bestAny = ent;
                }
            }
            target = bestTank ?? bestAny;
            targetLabel = target ? (target.nameData?.values.name || `entity#${target.id}`) : targetArg;
        } else if (/^\d+$/.test(targetArg)) {
            const id = parseInt(targetArg, 10);
            const ent = game.entities.inner[id];
            if (Entity.exists(ent) && LivingEntity.isLive(ent)) {
                target = ent;
                targetLabel = ent.nameData?.values.name || `entity#${ent.id}`;
            }
        } else {
            for (let id = 0; id <= game.entities.lastId; ++id) {
                const ent = game.entities.inner[id];
                if (Entity.exists(ent) && TankBody.isTank(ent) && ent.nameData.values.name === targetArg) {
                    target = ent;
                    targetLabel = ent.nameData.values.name;
                    break;
                }
            }
        }

        if (!target) {
            return `Target not found: ${targetArg}`;
        }

        const normEffect = effectArg.toLowerCase();
        if (normEffect === "clear") {
            target.effects.clearAll(game.tick);
            return `Cleared effects on ${targetLabel}`;
        }

        if (!Object.prototype.hasOwnProperty.call(EFFECT_BY_ID, normEffect)) {
            return `Unknown effect: ${effectArg}`;
        }

        const effectId = normEffect as EffectId;
        if (effectId === "frenzy" && (!TankBody.isTank(target) || !target.lockedHealth || !target.talents?.edgerunner)) {
            return "Frenzy requires Edgerunner and fire points above the cap";
        }
        const parsedDur = durationArg !== undefined ? Number(durationArg) : undefined;
        const parsedAmt = amountArg !== undefined ? Number(amountArg) : undefined;

        let durationSec = parsedDur !== undefined && Number.isFinite(parsedDur) ? parsedDur : undefined;
        let amount = parsedAmt !== undefined && Number.isFinite(parsedAmt) ? parsedAmt : undefined;

        // Ergonomic single-argument shorthand for freeze (points) and hunter (stacks)
        if ((effectId === "freeze" || effectId === "hunter") && amount === undefined && durationSec !== undefined) {
            amount = durationSec;
            durationSec = undefined;
        }

        const res = target.applyEffect(effectId, {
            durationSec,
            amount,
            sourceActor: selfLive && target !== selfLive ? selfLive.toCombatActorRef() : null,
        });

        if (res.applied) {
            return `Applied ${effectId} to ${targetLabel}`;
        }
        return `Blocked (${res.reason ?? "rejected"}): ${effectId} on ${targetLabel}`;
    },
    sandbox_damage: (
        client: Client,
        targetArg?: string,
        amountArg?: string,
        executeArg?: string
    ) => {
        const game = client.camera?.game;
        if (!game || !(game.arena instanceof SandboxArena)) {
            return "sandbox_damage is only available in Sandbox";
        }
        const amount = amountArg !== undefined ? Number(amountArg) : NaN;
        if (!targetArg || !Number.isFinite(amount) || amount <= 0) {
            return "Usage: sandbox_damage [self|target|cursor|id|name] [amount] [?executeThreshold]";
        }
        const executeThreshold = executeArg !== undefined ? Number(executeArg) : undefined;
        const execOpt = executeThreshold !== undefined && Number.isFinite(executeThreshold) && executeThreshold > 0
            ? executeThreshold
            : undefined;

        const selfPlayer = client.camera?.cameraData.values.player;
        const selfLive = Entity.exists(selfPlayer) && LivingEntity.isLive(selfPlayer) ? selfPlayer : null;

        let target: LivingEntity | null = null;
        let targetLabel = targetArg;
        const normTarget = targetArg.toLowerCase();

        if (normTarget === "self" || normTarget === "me") {
            target = selfLive;
            targetLabel = "self";
        } else if (normTarget === "target" || normTarget === "nearest" || normTarget === "cursor" || normTarget === "mouse") {
            const refX = normTarget === "cursor" || normTarget === "mouse"
                ? client.inputs.mouse.x
                : (selfLive?.positionData.values.x ?? client.camera?.cameraData.values.cameraX ?? 0);
            const refY = normTarget === "cursor" || normTarget === "mouse"
                ? client.inputs.mouse.y
                : (selfLive?.positionData.values.y ?? client.camera?.cameraData.values.cameraY ?? 0);
            let best: LivingEntity | null = null;
            let bestDist = Infinity;
            for (let id = 0; id <= game.entities.lastId; ++id) {
                const ent = game.entities.inner[id];
                if (!Entity.exists(ent) || !LivingEntity.isLive(ent) || ent.isChild || ent.deletionAnimation) continue;
                if (ent === selfLive || ent.isProjectile()) continue;
                const d = (ent.positionData.values.x - refX) ** 2 + (ent.positionData.values.y - refY) ** 2;
                if (d < bestDist) { bestDist = d; best = ent; }
            }
            target = best;
            targetLabel = target ? (target.nameData?.values.name || `entity#${target.id}`) : targetArg;
        } else if (/^\d+$/.test(targetArg)) {
            const ent = game.entities.inner[parseInt(targetArg, 10)];
            if (Entity.exists(ent) && LivingEntity.isLive(ent)) {
                target = ent;
                targetLabel = ent.nameData?.values.name || `entity#${ent.id}`;
            }
        } else {
            for (let id = 0; id <= game.entities.lastId; ++id) {
                const ent = game.entities.inner[id];
                if (Entity.exists(ent) && TankBody.isTank(ent) && ent.nameData.values.name === targetArg) {
                    target = ent;
                    targetLabel = ent.nameData.values.name;
                    break;
                }
            }
        }

        if (!target) {
            return `Target not found: ${targetArg}`;
        }

        target.receiveDamage(null, amount, { executeThreshold: execOpt });
        return `Dealt ${amount} damage to ${targetLabel}`;
    },
    ct_god: (client: Client, stateArg?: string) => {
        const game = client.camera?.game;
        if (!game || !(game.arena instanceof SandboxArena)) {
            return { id: SERVER_NOTIFICATION_IDS.SANDBOX_ONLY, color: 0xffaa33, durationMs: 3500 };
        }
        const arena = game.arena;
        if (!arena.consumeCommandQuota(client)) return;

        const cur = arena.getClientState(client).godMode;
        const norm = stateArg?.trim().toLowerCase();
        const next = norm === "on" || norm === "1" || norm === "true"
            ? true
            : norm === "off" || norm === "0" || norm === "false"
              ? false
              : !cur;
        arena.setClientGodMode(client, next);
        return { id: SERVER_NOTIFICATION_IDS.SANDBOX_GOD, params: { enabled: next }, durationMs: 2500 };
    },
    ct_nocd: (client: Client, stateArg?: string) => {
        const game = client.camera?.game;
        if (!game || !(game.arena instanceof SandboxArena)) {
            return { id: SERVER_NOTIFICATION_IDS.SANDBOX_ONLY, color: 0xffaa33, durationMs: 3500 };
        }
        const arena = game.arena;
        if (!arena.consumeCommandQuota(client)) return;

        const cur = arena.getClientState(client).noCooldown;
        const norm = stateArg?.trim().toLowerCase();
        const next = norm === "on" || norm === "1" || norm === "true"
            ? true
            : norm === "off" || norm === "0" || norm === "false"
              ? false
              : !cur;
        arena.setClientNoCooldown(client, next);
        return { id: SERVER_NOTIFICATION_IDS.SANDBOX_NOCD, params: { enabled: next }, durationMs: 2500 };
    },
    ct_clear: (client: Client) => {
        const game = client.camera?.game;
        if (!game || !(game.arena instanceof SandboxArena)) {
            return { id: SERVER_NOTIFICATION_IDS.SANDBOX_ONLY, color: 0xffaa33, durationMs: 3500 };
        }
        const arena = game.arena;
        if (!arena.consumeCommandQuota(client)) return;

        const player = client.camera?.cameraData.values.player;
        if (!Entity.exists(player) || !TankBody.isTank(player) || player.deletionAnimation) {
            return {
                id: SERVER_NOTIFICATION_IDS.SANDBOX_CLEAR,
                params: { ok: false, reason: "not_alive" },
                color: 0xffaa33,
                durationMs: 3000,
            };
        }
        player.effects.clearStatusEffectsOnly(game.tick);
        return { id: SERVER_NOTIFICATION_IDS.SANDBOX_CLEAR, params: { ok: true }, durationMs: 2500 };
    },
    ct_shapes: (client: Client, arg?: string) => {
        const game = client.camera?.game;
        if (!game || !(game.arena instanceof SandboxArena)) {
            return { id: SERVER_NOTIFICATION_IDS.SANDBOX_ONLY, color: 0xffaa33, durationMs: 3500 };
        }
        const arena = game.arena;
        if (!arena.consumeCommandQuota(client)) return;

        const norm = (arg ?? "10").trim().toLowerCase();
        if (norm === "clear") {
            const removed = arena.sandboxShapes.clearAllRoomShapes();
            return {
                id: SERVER_NOTIFICATION_IDS.SANDBOX_SHAPES,
                params: { action: "cleared", removed },
                durationMs: 2500,
            };
        }
        if (!/^\d+$/.test(norm)) {
            return {
                id: SERVER_NOTIFICATION_IDS.SANDBOX_SHAPES,
                params: { action: "usage" },
                color: 0xffaa33,
                durationMs: 3500,
            };
        }
        const requested = parseInt(norm, 10);
        if (!Number.isFinite(requested) || requested <= 0) {
            return {
                id: SERVER_NOTIFICATION_IDS.SANDBOX_SHAPES,
                params: { action: "invalid_count" },
                color: 0xffaa33,
                durationMs: 3500,
            };
        }
        const player = client.camera?.cameraData.values.player;
        const cx = Entity.exists(player) && ObjectEntity.isObject(player)
            ? player.positionData.values.x
            : (client.camera?.cameraData.values.cameraX ?? 0);
        const cy = Entity.exists(player) && ObjectEntity.isObject(player)
            ? player.positionData.values.y
            : (client.camera?.cameraData.values.cameraY ?? 0);

        const res = arena.sandboxShapes.spawnShapesAround(cx, cy, Math.min(requested, SANDBOX_SHAPES_BATCH_MAX));
        if (res.spawned === 0) {
            return {
                id: SERVER_NOTIFICATION_IDS.SANDBOX_SHAPES,
                params: { action: "full", max: SANDBOX_SHAPES_ROOM_MAX },
                color: 0xffaa33,
                durationMs: 3000,
            };
        }
        return {
            id: SERVER_NOTIFICATION_IDS.SANDBOX_SHAPES,
            params: {
                action: "spawned",
                spawned: res.spawned,
                total: res.totalAfter,
                max: SANDBOX_SHAPES_ROOM_MAX,
            },
            durationMs: 2500,
        };
    },
    ct_respawn: (client: Client) => {
        const game = client.camera?.game;
        if (!game || !(game.arena instanceof SandboxArena)) {
            return { id: SERVER_NOTIFICATION_IDS.SANDBOX_ONLY, color: 0xffaa33, durationMs: 3500 };
        }
        const arena = game.arena;
        if (!arena.consumeCommandQuota(client)) return;

        const res = arena.respawnClientInPlace(client);
        if (!res.ok) {
            return {
                id: SERVER_NOTIFICATION_IDS.SANDBOX_RESPAWN,
                params: { ok: false, reason: res.reason ?? "failed" },
                color: 0xffaa33,
                durationMs: 3000,
            };
        }
        return {
            id: SERVER_NOTIFICATION_IDS.SANDBOX_RESPAWN,
            params: { ok: true, x: Math.round(res.x), y: Math.round(res.y) },
            durationMs: 2500,
        };
    },
    ct_dummy: (client: Client, arg1?: string, arg2?: string, arg3?: string, arg4?: string) => {
        const game = client.camera?.game;
        if (!game || !(game.arena instanceof SandboxArena)) {
            return { id: SERVER_NOTIFICATION_IDS.SANDBOX_ONLY, color: 0xffaa33, durationMs: 3500 };
        }
        const arena = game.arena;
        if (!arena.consumeCommandQuota(client)) return;

        const norm1 = arg1?.trim().toLowerCase();
        if (norm1 === "clear") {
            const removed = arena.clearDummies();
            return {
                id: SERVER_NOTIFICATION_IDS.SANDBOX_DUMMY,
                params: { action: "cleared", removed },
                durationMs: 2500,
            };
        }

        let defensePoints = 0;
        if (norm1) {
            const parsedDp = Number(norm1);
            if (
                !Number.isFinite(parsedDp) ||
                parsedDp < SANDBOX_DUMMY_DEFENSE_MIN ||
                parsedDp > SANDBOX_DUMMY_DEFENSE_MAX
            ) {
                return {
                    id: SERVER_NOTIFICATION_IDS.SANDBOX_DUMMY,
                    params: {
                        action: "invalid_dp",
                        min: SANDBOX_DUMMY_DEFENSE_MIN,
                        max: SANDBOX_DUMMY_DEFENSE_MAX,
                    },
                    color: 0xffaa33,
                    durationMs: 3500,
                };
            }
            defensePoints = Math.round(parsedDp);
        }

        let moveMode: DummyMoveMode = "static";
        const move = arg2?.trim().toLowerCase();
        if (move) {
            if (move !== "static" && move !== "strafe" && move !== "orbit") {
                return {
                    id: SERVER_NOTIFICATION_IDS.SANDBOX_DUMMY,
                    params: { action: "invalid_move" },
                    color: 0xffaa33,
                    durationMs: 3500,
                };
            }
            moveMode = move;
        }

        let allowEffects = true;
        const fx = arg3?.trim().toLowerCase();
        if (fx) {
            if (fx !== "fx" && fx !== "nofx") {
                return {
                    id: SERVER_NOTIFICATION_IDS.SANDBOX_DUMMY,
                    params: { action: "invalid_fx" },
                    color: 0xffaa33,
                    durationMs: 3500,
                };
            }
            allowEffects = fx === "fx";
        }

        const rarity = RARITIES[Number(arg4?.trim() || 6)]?.id;
        if (rarity === undefined) {
            return {
                id: SERVER_NOTIFICATION_IDS.SANDBOX_DUMMY,
                params: { action: "invalid_rarity" },
                color: 0xffaa33,
                durationMs: 3500,
            };
        }

        const player = client.camera?.cameraData.values.player;
        const hasPlayer = Entity.exists(player) && ObjectEntity.isObject(player) && !player.deletionAnimation;
        const originX = hasPlayer ? player.positionData.values.x : (client.camera?.cameraData.values.cameraX ?? 0);
        const originY = hasPlayer ? player.positionData.values.y : (client.camera?.cameraData.values.cameraY ?? 0);
        const dx = client.inputs.mouse.x - originX;
        const dy = client.inputs.mouse.y - originY;
        const aimAngle =
            dx * dx + dy * dy > 1e-4
                ? Math.atan2(dy, dx)
                : hasPlayer
                  ? player.positionData.values.angle
                  : 0;

        const playerRadius = hasPlayer ? player.physicsData.values.size : 0;
        const dummyRadius = mobRadius(TRAINING.species, rarity);
        const spawnDist = Math.max(SANDBOX_DUMMY_SPAWN_DIST, playerRadius + dummyRadius + 200);

        const dummy = arena.spawnDummy({
            rarity,
            defensePoints,
            moveMode,
            allowEffects,
            anchorX: originX + Math.cos(aimAngle) * spawnDist,
            anchorY: originY + Math.sin(aimAngle) * spawnDist,
        });
        const total = arena.getDummies().length;
        return {
            id: SERVER_NOTIFICATION_IDS.SANDBOX_DUMMY,
            params: {
                action: "spawned",
                rarity: dummy.rarity,
                dp: dummy.defensePoints,
                move: dummy.moveMode,
                fx: dummy.allowEffects,
                total,
                max: SANDBOX_DUMMY_MAX_COUNT,
            },
            durationMs: 2500,
        };
    },
    ct_tune: (client: Client, ...args: string[]) => {
        const arena = client.camera?.game.arena;
        if (!(arena instanceof SandboxArena) || !SandboxArena.tuning) {
            return { id: SERVER_NOTIFICATION_IDS.SANDBOX_ONLY, color: 0xffaa33, durationMs: 3500 };
        }
        const state = arena.getClientState(client), times = state.tuneTimestampsMs, now = arena.clock();
        while (times.length && times[0] <= now - 1000) times.shift();
        if (times.length >= TUNE_RATE) return { id: SERVER_NOTIFICATION_IDS.SANDBOX_RATE_LIMIT, params: { limit: TUNE_RATE }, color: 0xffaa33, durationMs: 3500 };
        times.push(now);
        const name = client.camera?.cameraData.values.player?.nameData?.values.name || client.lastSpawnName || "";
        if (!SandboxArena.tuning.command(state, name, args)) return `Usage: ct_tune ${commandDefinitions.ct_tune.usage}`;
    },
    ct_meter: (client: Client, stateArg?: string) => {
        const game = client.camera?.game;
        if (!game || !(game.arena instanceof SandboxArena)) {
            return { id: SERVER_NOTIFICATION_IDS.SANDBOX_ONLY, color: 0xffaa33, durationMs: 3500 };
        }
        const arena = game.arena;
        if (!arena.consumeCommandQuota(client)) return;

        const norm = stateArg?.trim().toLowerCase();
        let next: boolean;
        if (norm === undefined || norm === "") {
            const cur = Boolean(client.camera && arena.getOrCreateMeterForCamera(client.camera).active);
            next = !cur;
        } else if (norm === "on" || norm === "1" || norm === "true") {
            next = true;
        } else if (norm === "off" || norm === "0" || norm === "false") {
            next = false;
        } else {
            return {
                id: SERVER_NOTIFICATION_IDS.SANDBOX_METER,
                params: { ok: false, reason: "usage" },
                color: 0xffaa33,
                durationMs: 3500,
            };
        }
        arena.setClientMeter(client, next);
        return { id: SERVER_NOTIFICATION_IDS.SANDBOX_METER, params: { ok: true, enabled: next }, durationMs: 2500 };
    },
    training_meter: (client: Client, actionArg?: string) => {
        const game = client.camera?.game;
        if (!game) return;
        const norm = actionArg?.trim().toLowerCase();
        if (norm !== "reset" && norm !== "close") return;
        game.arena.handleTrainingMeterCommand(client, norm);
    }
} as Record<CommandID, CommandCallback>

export const executeCommand = (client: Client, cmd: string, args: string[]) => {
    if (
        !Object.prototype.hasOwnProperty.call(commandDefinitions, cmd) ||
        !Object.prototype.hasOwnProperty.call(commandCallbacks, cmd)
    ) {
        saveToVLog(`${client.toString()} tried to run the invalid command ${cmd}`);
        const allowed = Object.values(commandDefinitions).filter(def => client.accessLevel >= def.permissionLevel);
        const similar = findSimilar(cmd, allowed.map(def => ({ value: def.id, names: [def.id] })), 3);
        client.notify(
            JSON.stringify({ reason: "unknown", cmd, ...(similar.length ? { similar } : {}) }),
            0xffaa33,
            8000,
            SERVER_NOTIFICATION_IDS.COMMAND_ERROR,
        );
        return;
    }

    if (client.accessLevel < commandDefinitions[cmd as CommandID].permissionLevel) {
        saveToVLog(`${client.toString()} tried to run the command ${cmd} with a permission that was too low`);
        client.notify(
            JSON.stringify({ reason: "denied", cmd }),
            0xffaa33,
            8000,
            SERVER_NOTIFICATION_IDS.COMMAND_ERROR,
        );
        return;
    }

    const commandDefinition = commandDefinitions[cmd as CommandID];
    if (commandDefinition.isCheat) client.setHasCheated(true);

    const response = commandCallbacks[cmd as CommandID](client, ...args);
    if (typeof response === "string" && response) {
        client.notify(response, 0x00FFA0, 5000, `cmd-callback${commandDefinition.id}`);
    } else if (response && typeof response === "object") {
        client.notify(
            JSON.stringify(response.params ?? {}),
            response.color ?? 0x00FFA0,
            response.durationMs ?? 5000,
            response.id
        );
    }
}
