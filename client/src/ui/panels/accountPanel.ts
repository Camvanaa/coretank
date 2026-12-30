import type { Account } from "../../../../shared/src/account";
import { accountSettings } from "../accountUi";
import { el } from "../arena/dom";
import { Panel, type PanelHost } from "./frame";

/** Top-left Account management panel (key backup, key login, username/password binding & sign-in). */
export class AccountPanel extends Panel {
    private readonly wrap = el("div", "pn-scroll pn-account");
    private renderedKey = "";

    public constructor(host: PanelHost) {
        super("account", host, "account.title");
        this.body.append(this.wrap);
        this.rebuild("");
    }

    protected update(acct: Account): void {
        const key = `${acct.id}:${acct.username ?? ""}`;
        if (key === this.renderedKey) return;
        this.rebuild(key);
    }

    private rebuild(key: string): void {
        this.renderedKey = key;
        this.wrap.replaceChildren(accountSettings());
    }
}
