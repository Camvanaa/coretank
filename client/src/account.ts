import { ECONOMY } from "../../shared/src/catalog/economy";
import type { Account, CoreUnit, CraftSummary, PvpReward, Session } from "../../shared/src/account";
import type { WarpHistoryEntry, WarpPullResultItem } from "../../shared/src/catalog/warp";
import type { CaseHistoryEntry, CaseOpenResultItem } from "../../shared/src/catalog/weaponCases";
import type { IssueContext, IssueKind } from "../../shared/src/issue";
import type { SquadRequest, SquadView } from "../../shared/src/squad";
import { t, type MessageKey } from "./i18n";
import { getClientMountPrefix } from "./mountBase";

const MOUNT_PREFIX = getClientMountPrefix();
const STORAGE = "coretank:accountKey" + MOUNT_PREFIX;
export let account: Account | undefined;
export let accountKey = "";

type Result = {
    account: Account;
    key?: string;
    summary?: CraftSummary;
    results?: WarpPullResultItem[] | CaseOpenResultItem[];
    result?: WarpPullResultItem | CaseOpenResultItem;
    alloy?: number;
};

async function post(action: string, body: object, key: string) {
    const response = await fetch(`${MOUNT_PREFIX}/api/account/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? "unavailable");
    return data;
}

export async function request(action: string, body = {}, key = accountKey): Promise<Result> {
    const data = await post(action, body, key);
    if (!data.account) throw new Error("unavailable");
    return data;
}

/** The squad is not part of the account kept here, so its answers never redraw anything else. */
export async function requestSquad(body: SquadRequest): Promise<SquadView | null> {
    const { squad } = await post("squad", body, accountKey);
    if (squad === undefined) throw new Error("unavailable");
    return squad;
}

const ISSUE_API_ERRORS = new Set(["rateLimited", "invalidKey", "badRequest", "unavailable"]);

export async function submitIssue(kind: IssueKind, text: string, context: IssueContext): Promise<string> {
    if (!accountKey) throw new Error("invalidKey");
    let data: { issue?: unknown };
    try {
        data = await post("issue", { kind, text, context }, accountKey);
    } catch (error) {
        const code = error instanceof Error ? error.message : "";
        if (ISSUE_API_ERRORS.has(code)) throw error;
        throw new Error("network");
    }
    if (typeof data.issue !== "string" || !data.issue) throw new Error("unavailable");
    return data.issue;
}

export function saveSession(session: Session): void {
    localStorage.setItem(STORAGE, session.key);
    accountKey = session.key;
    account = session.account;
}

/** The next load of the page makes a new guest. */
export function forgetAccount(): void {
    localStorage.removeItem(STORAGE);
}

export function errorText(error: unknown): string {
    const code = error instanceof Error ? error.message : "";
    if (code === "upgradeLocked") return t("unit.upgradeLocked", { level: ECONOMY.alloyUpgradeLevel });
    const errors: Record<string, MessageKey> = {
        funds: "inventory.funds",
        limit: "inventory.limit",
        item: "inventory.missing",
        started: "inventory.started",
        squadFull: "squad.full",
        squadInvalid: "squad.invalid",
        squadSoloZone: "squad.soloZone",
        firstforgeLocked: "map.firstForgeRequirement",
        insideOnly: "map.insideOnly",
        squadNone: "squad.none",
        points: "unit.points",
        overloadRequired: "tree.overloadRequired",
        invalidKey: "account.invalidKey",
        badName: "account.badName",
        shortPassword: "account.shortPassword",
        taken: "account.taken",
        credentials: "account.credentials",
        rateLimited: "account.rateLimited",
        bound: "account.alreadyBound",
    };
    return t(errors[code] ?? "account.unavailable");
}

export async function initializeAccount(): Promise<void> {
    const saved = localStorage.getItem(STORAGE);
    const result = await request(saved ? "read" : "guest", {}, saved ?? "");
    saveSession({ account: result.account, key: saved || result.key! });
}

export async function submit(action: string, body: object): Promise<Result> {
    const result = await request(action, body);
    // Only a read brings these along
    account = {
        ...result.account,
        bestiary: result.account.bestiary ?? account?.bestiary,
        starts: result.account.starts ?? account?.starts,
        story: result.account.story ?? account?.story,
        craftTotals: result.account.craftTotals ?? account?.craftTotals,
        warp: result.account.warp ?? account?.warp,
    };
    return { ...result, account };
}

export async function updateAccount(action: string, body: object): Promise<Account> {
    return (await submit(action, body)).account;
}

/**
 * Reads the account and keeps it. The answer may lack a change made here meanwhile, so it is then read again; one
 * without news keeps the present object, so that nothing is drawn again for it.
 */
export async function refreshAccount(): Promise<Account> {
    const before = account;
    const { account: next } = await request("read");
    if (account !== before) return refreshAccount();
    if (account && JSON.stringify(next) === JSON.stringify(account)) return account;
    account = next;
    return next;
}

export async function requestWarpHistory(banner?: string, limit = 50): Promise<WarpHistoryEntry[]> {
    const data = await post("warp-history", { ...(banner ? { banner } : {}), limit }, accountKey);
    if (!Array.isArray(data.history)) throw new Error("unavailable");
    return data.history as WarpHistoryEntry[];
}

export async function requestCaseHistory(caseId?: string, limit = 60): Promise<CaseHistoryEntry[]> {
    const data = await post("case-history", { ...(caseId ? { caseId } : {}), limit }, accountKey);
    if (!Array.isArray(data.history)) throw new Error("unavailable");
    return data.history as CaseHistoryEntry[];
}

/** The zone reports level, XP and talents as they change; the account itself is only read now and then. */
export function adoptUnit(unit: CoreUnit): void {
    if (!account) return;
    const shared = unit.level >= ECONOMY.alloyUpgradeLevel;
    account = { ...account, cores: account.cores.map(u => {
        if (u.id === unit.id) {
            return {
                ...u,
                ...unit,
                temper: unit.temper ?? u.temper,
                temperUnlocked: unit.temperUnlocked ?? u.temperUnlocked,
            };
        }
        return shared && u.level >= ECONOMY.alloyUpgradeLevel ? { ...u, level: unit.level, xp: unit.xp } : u;
    }) };
}

export function creditPvpReward({ amount, pvpAlloy, pvpCap }: PvpReward): void {
    if (!account) return;
    account.alloy += amount;
    account.pvpAlloy = pvpAlloy;
    account.pvpCap = pvpCap;
}
