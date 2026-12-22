import { account, request } from "../account";
import type { DiepNetClient } from "../net/client";
import type { LoadoutStore } from "./store";

/** Reports the owned loadout in use here to the server, which shows it to squad mates. */
export class ActiveLoadoutSync {
    private zoneLoadout = "";
    private sending = false;
    /** Last value sent. Not repeated when another device changes the account afterwards, or the two would never stop. */
    private sent: string | null | undefined;

    public constructor(private readonly store: LoadoutStore, private readonly net: DiepNetClient) {
        // The store reports changes to its listeners in the middle of updating them, and `account` may be newer than it
        store.subscribe(() => queueMicrotask(() => void this.send()));
    }

    /** Entering a zone and each switch inside it count as a new choice, once the server has carried it out. */
    public update(alive: boolean): void {
        const id = (alive && this.net.state.zone?.loadout) || "";
        // The store selects a new or copied loadout, but the one in the field stays the current one
        if (id && id !== this.store.getSelectedId()) void this.store.selectById(id);
        if (id === this.zoneLoadout) return;
        this.zoneLoadout = id;
        if (!id) return;
        this.sent = undefined;
        void this.send();
    }

    private async send(): Promise<void> {
        if (this.sending || !this.store.owned || !account) return;
        const record = this.store.getSelectedRecord();
        const id = this.zoneLoadout || (record && !record.needsAdjustment ? record.loadout.id : null);
        if (id === account.activeLoadout || id === this.sent) return;
        this.sending = true;
        this.sent = id;
        try {
            const { activeLoadout } = (await request("active-loadout", { id })).account;
            account.activeLoadout = activeLoadout;
        } catch {
            // The next change of the store tries again
            this.sent = undefined;
        }
        this.sending = false;
        if (this.sent !== undefined) void this.send();
    }
}
