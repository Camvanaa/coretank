import { inventoryActions } from "./inventory";
import { ECONOMY } from "../../shared/src/catalog/economy";
import type { Account, CraftSummary, Session } from "../../shared/src/account";
import { t, type MessageKey } from "./i18n";
import { el } from "./ui/arena/dom";

const STORAGE = "coretank:accountKey";
export let account: Account | undefined;
export let accountKey = "";

type Result = { account: Account; key?: string; summary?: CraftSummary };
export async function request(action: string, body = {}, key = accountKey): Promise<Result> {
    const response = await fetch(`/api/account/${action}`, {
        method: "POST", headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok || !data.account) throw new Error(data.error ?? "unavailable");
    return data;
}

function save(session: Session): void {
    localStorage.setItem(STORAGE, session.key);
    accountKey = session.key;
    account = session.account;
    renderWallet();
}

export function errorText(error: unknown): string {
    const code = error instanceof Error ? error.message : "";
    const errors: Record<string, MessageKey> = {
        funds: "inventory.funds", limit: "inventory.limit", item: "inventory.missing", started: "inventory.started",
        claimed: "account.claimed",
        points: "unit.points",
        invalidKey: "account.invalidKey", badName: "account.badName", shortPassword: "account.shortPassword",
        taken: "account.taken", credentials: "account.credentials", rateLimited: "account.rateLimited", bound: "account.alreadyBound",
    };
    return t(errors[code] ?? "account.unavailable");
}

export async function initializeAccount(): Promise<boolean> {
    try {
        const saved = localStorage.getItem(STORAGE);
        const result = await request(saved ? "read" : "guest", {}, saved ?? "");
        save({ account: result.account, key: saved || result.key! });
        return true;
    } catch (error) {
        recovery(errorText(error));
        return false;
    }
}

export function recovery(message: string): void {
    if (document.querySelector(".account-recovery")) return;
    const dialog = el("dialog", "account-recovery", {}, [el("p", "", {}, [message]), accountSettings()]);
    document.body.append(dialog);
    dialog.oncancel = event => event.preventDefault();
    dialog.showModal();
}

export function accountSettings(): HTMLElement {
    const status = el("div", "account-status", { role: "status" });
    const root = el("section", "account-settings", {}, [el("strong", "account-id ol", {}, [
        t("account.title") + (account ? ` · ${account.id.slice(0, 10)}` : ""),
    ])]);
    const input = (name: string, label: MessageKey, type = "password") => {
        const field = el("input", `account-${name}`, { type, placeholder: t(label), "aria-label": t(label), autocomplete: "off" });
        root.append(field);
        return field;
    };
    const action = (name: string, label: MessageKey, run: () => Promise<void>) => {
        const button = el("button", `ab ab-blue account-${name}`, { type: "button" }, [t(label)]);
        button.onclick = async () => {
            button.disabled = true;
            try { await run(); }
            catch (error) { status.textContent = errorText(error); }
            finally { button.disabled = false; }
        };
        root.append(button);
    };
    if (account) action("copy", "account.copy", async () => {
        await navigator.clipboard.writeText(accountKey);
        status.textContent = t("account.copied");
    });
    else {
        action("retry", "account.retry", async () => location.reload());
        action("guest", "account.guest", async () => { localStorage.removeItem(STORAGE); location.reload(); });
    }
    const key = input("key", "account.key");
    action("switch", "account.switch", async () => {
        const value = key.value.trim();
        if (!/^[\w-]{43}$/.test(value)) throw new Error("invalidKey");
        save({ account: (await request("read", {}, value)).account, key: value });
        location.reload();
    });
    const username = input("username", "account.username", "text");
    const password = input("password", "account.password");
    const credentials = () => ({ username: username.value, password: password.value });
    action("login", "account.login", async () => {
        const session = await request("login", credentials(), "");
        save({ account: session.account, key: session.key! });
        location.reload();
    });
    if (account?.username) {
        root.append(el("strong", "account-bound", {}, [account.username]));
        const previous = input("previous", "account.previous");
        const updated = input("new", "account.new");
        action("change", "account.change", async () => {
            await request("password", { previous: previous.value, password: updated.value });
            previous.value = updated.value = "";
            status.textContent = t("account.changed");
        });
    } else if (account) {
        action("bind", "account.bind", async () => {
            account = (await request("bind", credentials())).account;
            root.replaceWith(accountSettings());
        });
    }
    root.append(status);
    return root;
}

let wallet: HTMLElement | undefined;
export async function submit(action: string, body: object) {
    const result = await request(action, body);
    account = result.account;
    renderWallet();
    return result;
}
export async function updateAccount(action: string, body: object) {
    return (await submit(action, body)).account;
}
let midnight: number | undefined;

export function createWallet(): HTMLElement {
    wallet = el("div", "account-wallet");
    renderWallet();
    return wallet;
}

export function renderWallet(): void {
    if (!wallet || !account) return;
    window.clearTimeout(midnight);
    const next = account.nextCheckIn;
    const amount = el("span", "alloy-balance ol", {}, [t("account.alloy", { amount: account.alloy })]);
    const button = el("button", "ab ab-green daily-claim", { type: "button" }, [next ? t("account.claimed") :
        t("account.claim", { amount: ECONOMY.dailyAlloy })]);
    button.disabled = next !== null;
    if (next) midnight = window.setTimeout(() => {
        button.disabled = false;
        button.textContent = t("account.claim", { amount: ECONOMY.dailyAlloy });
    }, Math.min(86400000, Math.max(0, next - Date.now())));
    button.onclick = async () => {
        button.disabled = true;
        try {
            account = (await request("check-in")).account;
            renderWallet();
        } catch (error) {
            button.textContent = errorText(error);
            button.disabled = false;
            if (error instanceof Error && error.message === "claimed") {
                account = (await request("read")).account;
                renderWallet();
            }
        }
    };
    wallet.replaceChildren(amount, button, ...inventoryActions(account, submit, errorText));
}
