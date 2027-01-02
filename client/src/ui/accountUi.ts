import {
    account,
    accountKey,
    errorText,
    forgetAccount,
    refreshAccount,
    request,
    saveSession,
    submit,
} from "../account";
import { copyTextWithFallback } from "./arena/clipboard";
import { t, type MessageKey } from "../i18n";
import { el, noFocus, withIcon } from "./arena/dom";
import { ICONS } from "./arena/icons";
import { openOverlay, type Overlay } from "./overlay";

export function recovery(message: string): void {
    if (document.querySelector(".account-recovery")) return;
    const body = el("div", "ah-recovery-body ct-scroll", {}, [
        el("p", "ah-recovery-msg ol-thin", { role: "alert" }, [message]),
        accountSettings(),
    ]);
    const panel = el("div", "ap ct-window ct-win-s ah-recovery-card", {}, [
        el("header", "ah-recovery-head", {}, [el("h2", "ol", {}, [t("account.title")])]),
        body,
    ]);
    const root = el(
        "section",
        "account-recovery ah-recovery-overlay",
        { role: "dialog", "aria-modal": "true", "aria-label": t("account.title") },
        [panel]
    );
    openOverlay({ root, sticky: true, onEscape: () => true });
}

let elsewhere: Overlay | null = null;

/** Covers a page whose account is in use on another one, until the player takes it back here. */
export function signedInElsewhere(takeBack: () => void): void {
    elsewhere?.close();
    const button = el("button", "ab ab-blue", { type: "button", disabled: true }, [t("account.continueHere")]);
    // A click or key meant for the game must not take the account back.
    noFocus(button);
    window.setTimeout(() => { button.disabled = false; }, 1000);
    const root = el(
        "section",
        "ah-elsewhere ah-recovery-overlay",
        { role: "alertdialog", "aria-modal": "true", "aria-label": t("account.elsewhere") },
        [el("div", "ap ah-recovery-card ah-elsewhere-card", {}, [el("h2", "ol", {}, [t("account.elsewhere")]), button])]
    );
    button.onclick = async () => {
        button.disabled = true;
        // The other page may have changed the account. If this fails, connecting tries again by itself.
        await refreshAccount().catch(() => {});
        elsewhere?.close();
        takeBack();
    };
    elsewhere = openOverlay({ root, sticky: true, onEscape: () => true });
}

/** Account settings block styled to match the unified Settings form layout. */
export function accountSettings(): HTMLElement {
    const status = el("div", "account-status is-empty ol-thin", { role: "status" }, ["\u00a0"]);
    const setStatus = (text: string, tone: "ok" | "bad" = "ok") => {
        status.textContent = text || "\u00a0";
        status.dataset.tone = tone;
        status.classList.toggle("is-empty", !text);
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
                    if (!(await copyTextWithFallback(accountKey))) throw new Error("copy");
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
                    forgetAccount();
                    location.reload();
                }),
            ])
        );
    }

    const keyInput = makeField("key", "account.key");
    const switchBtn = makeAction("switch", "account.switch", "ab-gray", async () => {
        const value = keyInput.value.trim();
        if (!/^[\w-]{43}$/.test(value)) throw new Error("invalidKey");
        saveSession({ account: (await request("read", {}, value)).account, key: value });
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
        saveSession({ account: session.account, key: session.key! });
        location.reload();
    });
    const credActions: HTMLElement[] = [loginBtn];
    if (account && !account.username) {
        credActions.push(
            makeAction("bind", "account.bind", "ab-green", async () => {
                await submit("bind", credentials());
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
