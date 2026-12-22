import { bestiaryButton } from "./bestiary";
import { inventoryActions } from "./inventory";
import { ECONOMY } from "../../shared/src/catalog/economy";
import type { Account, BestiaryEntry, CoreUnit, CraftSummary, PvpReward, Session } from "../../shared/src/account";
import { t, type MessageKey } from "./i18n";
import { el, noFocus, withIcon } from "./ui/arena/dom";
import { ICONS } from "./ui/arena/icons";
import { formatCheckInTime, pulseBalance } from "./ui/components/alloyFly";
import { BarFill } from "./ui/components/bar";
import { openSquadOverlay } from "./ui/expedition/squadOverlay";

const STORAGE = "coretank:accountKey";
const DAY_MS = 86_400_000;
export let account: Account | undefined;
export let accountKey = "";

type Result = { account: Account; key?: string; summary?: CraftSummary };
export async function request(action: string, body = {}, key = accountKey): Promise<Result> {
    const response = await fetch(`/api/account/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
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
    if (code === "claimed") {
        return account?.nextCheckIn
            ? t("account.claimed", { time: formatCheckInTime(account.nextCheckIn) })
            : t("account.unavailable");
    }
    if (code === "upgradeLocked") return t("unit.upgradeLocked", { level: ECONOMY.alloyUpgradeLevel });
    const errors: Record<string, MessageKey> = {
        funds: "inventory.funds",
        limit: "inventory.limit",
        item: "inventory.missing",
        started: "inventory.started",
        squadFull: "squad.full",
        squadInvalid: "squad.invalid",
        points: "unit.points",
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
    const panel = el("div", "ap ah-recovery-card", {}, [
        el("h2", "ol", {}, [t("account.title")]),
        el("p", "ah-recovery-msg ol-thin", { role: "alert" }, [message]),
        accountSettings(),
    ]);
    const overlay = el(
        "section",
        "account-recovery ah-recovery-overlay",
        { role: "dialog", "aria-modal": "true", "aria-label": t("account.title") },
        [panel]
    );
    (document.querySelector("#arena-hud") ?? document.body).append(overlay);
}

/** Covers a page whose account is in use on another one, until the player takes it back here. */
export function signedInElsewhere(takeBack: () => void): void {
    document.querySelector(".ah-elsewhere")?.remove();
    const button = el("button", "ab ab-blue", { type: "button", disabled: true }, [t("account.continueHere")]);
    // A click or key meant for the game must not take the account back.
    noFocus(button);
    window.setTimeout(() => { button.disabled = false; }, 1000);
    const overlay = el(
        "section",
        "ah-elsewhere ah-recovery-overlay",
        { role: "alertdialog", "aria-modal": "true", "aria-label": t("account.elsewhere") },
        [el("div", "ap ah-recovery-card ah-elsewhere-card", {}, [el("h2", "ol", {}, [t("account.elsewhere")]), button])]
    );
    button.onclick = async () => {
        button.disabled = true;
        // The other page may have changed the account. If this fails, connecting tries again by itself.
        await refreshAccount().catch(() => {});
        overlay.remove();
        takeBack();
    };
    (document.querySelector("#arena-hud") ?? document.body).append(overlay);
}

/** Account settings block styled to match the existing v1 Settings form layout. */
export function accountSettings(): HTMLElement {
    const status = el("div", "account-status ol-thin", { role: "status", hidden: true });
    const setStatus = (text: string, tone: "ok" | "bad" = "ok") => {
        status.textContent = text;
        status.dataset.tone = tone;
        status.hidden = !text;
    };

    const root = el("section", "account-settings adark");

    const idHeader = el("div", "acct-head-row", {}, [
        el("strong", "account-id ol-thin", {}, [
            t("account.title") + (account ? ` · ${account.id.slice(0, 10)}` : ""),
        ]),
    ]);
    if (account?.username) {
        idHeader.append(el("span", "account-bound hg-pill hg-pill-active ol-thin", {}, [account.username]));
    }
    root.append(idHeader);

    const makeField = (name: string, labelKey: MessageKey, type = "password"): HTMLInputElement =>
        el("input", `ah-settings-input account-${name}`, {
            type,
            placeholder: t(labelKey),
            "aria-label": t(labelKey),
            autocomplete: "off",
        });

    const makeAction = (
        name: string,
        labelKey: MessageKey,
        variant: "ab-blue" | "ab-green" | "ab-gray",
        run: () => Promise<void>,
        iconSvg?: string
    ): HTMLButtonElement => {
        const button = el("button", `ab ${variant} acct-btn account-${name}`, { type: "button" }, [t(labelKey)]);
        if (iconSvg) withIcon(button, iconSvg);
        noFocus(button);
        button.onclick = async () => {
            button.disabled = true;
            setStatus("");
            try {
                await run();
            } catch (error) {
                setStatus(errorText(error), "bad");
            } finally {
                button.disabled = false;
            }
        };
        return button;
    };

    // Group 1: Copy key / Recovery actions + Sign in with key
    const keyGroup = el("div", "acct-group");
    if (account) {
        keyGroup.append(
            makeAction(
                "copy",
                "account.copy",
                "ab-blue",
                async () => {
                    await navigator.clipboard.writeText(accountKey);
                    setStatus(t("account.copied"), "ok");
                },
                ICONS.copy
            )
        );
    } else {
        keyGroup.append(
            el("div", "acct-btn-row", {}, [
                makeAction("retry", "account.retry", "ab-blue", async () => location.reload()),
                makeAction("guest", "account.guest", "ab-gray", async () => {
                    localStorage.removeItem(STORAGE);
                    location.reload();
                }),
            ])
        );
    }

    const keyInput = makeField("key", "account.key");
    const switchBtn = makeAction("switch", "account.switch", "ab-gray", async () => {
        const value = keyInput.value.trim();
        if (!/^[\w-]{43}$/.test(value)) throw new Error("invalidKey");
        save({ account: (await request("read", {}, value)).account, key: value });
        location.reload();
    });
    keyGroup.append(el("div", "acct-inline-row", {}, [keyInput, switchBtn]));
    root.append(keyGroup);

    // Group 2: Username & Password (Sign in / Bind)
    const credGroup = el("div", "acct-group");
    credGroup.append(el("div", "acct-group-title ol-thin", {}, [t("account.sectionCredentials")]));
    const username = makeField("username", "account.username", "text");
    const password = makeField("password", "account.password");
    const credentials = () => ({ username: username.value, password: password.value });

    const loginBtn = makeAction("login", "account.login", "ab-blue", async () => {
        const session = await request("login", credentials(), "");
        save({ account: session.account, key: session.key! });
        location.reload();
    });
    const credActions: HTMLElement[] = [loginBtn];
    if (account && !account.username) {
        credActions.push(
            makeAction("bind", "account.bind", "ab-green", async () => {
                account = (await request("bind", credentials())).account;
                root.replaceWith(accountSettings());
            })
        );
    }
    credGroup.append(username, password, el("div", "acct-btn-row", {}, credActions));
    root.append(credGroup);

    // Group 3: Change password (only when bound)
    if (account?.username) {
        const pwGroup = el("div", "acct-group");
        pwGroup.append(el("div", "acct-group-title ol-thin", {}, [t("account.sectionPassword")]));
        const previous = makeField("previous", "account.previous");
        const updated = makeField("new", "account.new");
        const changeBtn = makeAction("change", "account.change", "ab-blue", async () => {
            await request("password", { previous: previous.value, password: updated.value });
            previous.value = updated.value = "";
            setStatus(t("account.changed"), "ok");
        });
        pwGroup.append(previous, updated, changeBtn);
        root.append(pwGroup);
    }

    root.append(status);
    return root;
}

let wallet: HTMLElement | undefined;
let midnight: number | undefined;

export async function submit(action: string, body: object): Promise<Result> {
    const result = await request(action, body);
    // Only a read brings the bestiary along
    account = { ...result.account, bestiary: result.account.bestiary ?? account?.bestiary };
    renderWallet();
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
    renderWallet();
    return next;
}

/** The zone reports level, XP and talents as they change; the account itself is only read now and then. */
export function adoptUnit(unit: CoreUnit): void {
    if (account) account = { ...account, cores: account.cores.map((u) => (u.id === unit.id ? unit : u)) };
}

export function creditPvpReward({ amount, pvpAlloy, pvpCap }: PvpReward): void {
    if (!account) return;
    account.alloy += amount;
    account.pvpAlloy = pvpAlloy;
    account.pvpCap = pvpCap;
    renderWallet();
}

export function createWallet(): HTMLElement {
    wallet = el("div", "account-wallet");
    renderWallet();
    return wallet;
}

export function renderWallet(animateBump = false): void {
    if (!wallet || !account) return;
    window.clearTimeout(midnight);
    // Check-in and the PvP Alloy limit both start over at midnight UTC
    midnight = window.setTimeout(() => {
        if (!account) return;
        account.nextCheckIn = null;
        account.pvpAlloy = 0;
        renderWallet();
    }, DAY_MS - (Date.now() % DAY_MS));
    const next = account.nextCheckIn;

    const amountText = el("span", "alloy-balance-val ol-thin", {}, [
        t("account.alloy", { amount: account.alloy }),
    ]);
    const amount = withIcon(el("div", "alloy-balance", {}, [amountText]), ICONS.alloy);

    const claimedText = next
        ? t("account.claimed", { time: formatCheckInTime(next) })
        : t("account.claim", { amount: ECONOMY.dailyAlloy });

    const claimBtn = el(
        "button",
        `ab ${next ? "ab-gray is-claimed" : "ab-green"} daily-claim`,
        { type: "button", disabled: next !== null },
        [claimedText]
    );
    if (!next) withIcon(claimBtn, ICONS.checkIn);
    noFocus(claimBtn);

    claimBtn.onclick = async () => {
        claimBtn.disabled = true;
        try {
            account = (await request("check-in")).account;
            renderWallet(true);
        } catch (error) {
            claimBtn.textContent = errorText(error);
            claimBtn.disabled = false;
            if (error instanceof Error && error.message === "claimed") {
                await refreshAccount();
            }
        }
    };

    const topRow = el("div", "ah-wallet-top", {}, [amount, claimBtn]);

    const { pvpAlloy, pvpCap } = account;
    const full = pvpAlloy >= pvpCap;
    const pvpText = full ? t("account.pvpFull") : t("account.pvpToday", { amount: pvpAlloy, cap: pvpCap });
    const pvpBar = el(
        "div",
        `ah-pvp-bar${full ? " is-full" : ""}`,
        {
            role: "progressbar",
            "aria-valuemin": "0",
            "aria-valuemax": String(pvpCap),
            "aria-valuenow": String(pvpAlloy),
            "aria-valuetext": pvpText,
            title: t("account.pvpHint", { cap: pvpCap }),
        },
        [new BarFill(pvpAlloy / pvpCap).root, el("span", "ol-thin", {}, [pvpText])]
    );

    const squadBtn = el("button", "ab ab-purple squad-open", { type: "button" }, [t("squad.open")]);
    noFocus(squadBtn);
    squadBtn.onclick = showSquad;

    const bestiaryBtn = bestiaryButton(readBestiary);
    bestiaryBtn.className = "ab ab-purple bestiary-open";
    noFocus(bestiaryBtn);

    const actions = inventoryActions(account, submit, errorText);
    const actionsRow = el("div", "ah-wallet-actions", {}, [...actions, squadBtn, bestiaryBtn]);

    wallet.replaceChildren(topRow, pvpBar, actionsRow);
    if (animateBump) {
        pulseBalance(amount);
    }
}

export async function readBestiary(): Promise<BestiaryEntry[]> {
    return (await refreshAccount()).bestiary ?? [];
}

function showSquad() {
    openSquadOverlay({
        readAccount: refreshAccount,
        submitSquad: (action, value, name) => updateAccount("squad", { action, value, name }),
        describeError: errorText,
        getPlayerName: () => document.querySelector<HTMLInputElement>(".ah-name")?.value ?? "",
        getActiveUnitId: () => window.__DIEP_NATIVE__?.loadouts.getSelectedLoadout()?.unit ?? null,
        getSelectedLoadout: () => window.__DIEP_NATIVE__?.loadouts.getSelectedLoadout() ?? null,
    });
}
