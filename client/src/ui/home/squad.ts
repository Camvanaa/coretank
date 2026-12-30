import { SQUAD, type SquadMate, type SquadRequest, type SquadView, type SquadZone } from "../../../../shared/src/squad";
import { account, errorText, requestSquad } from "../../account";
import { getLocale, t, type MessageKey } from "../../i18n";

const NOTICE_MS = 3200;
const ERROR_MS = 4000;
const TICK_MS = 200;
const HIDDEN_POLL_MS = 5000;

export interface Notice {
    readonly text: string;
    readonly until: number;
}

export const zoneName = (zone: SquadZone): string => t(`mode.${zone}` as MessageKey);
export const mateName = (mate: { name: string }): string => mate.name || t("hud.unnamed");
export const listNames = (mates: readonly { name: string }[]): string => mates.map(mateName).join(getLocale() === "zh-CN" ? "、" : ", ");

/** The player's squad as the server last reported it, and what he can do with it. Nothing is pushed, so it asks. */
export class HomeSquad {
    public view: SquadView | null = null;
    /** The panel is open without a squad. */
    public opened = false;
    /** "Public" before there is a squad to apply it to. */
    public open = false;
    public finding = false;
    public notices: Notice[] = [];
    /** When all enter together, or 0. */
    public startsAt = 0;
    private error = "";
    private errorUntil = 0;
    private receivedAt = 0;
    private readAt = 0;
    private reading = false;
    /** Counts the requests that change something: an older answer to a read says nothing any more. */
    private changes = 0;
    private timer = 0;

    public constructor(private readonly playerName: () => string, private readonly start: () => void) {}

    public get me(): SquadMate | undefined {
        return this.view?.members.find((m) => m.id === account?.id);
    }

    public get others(): SquadMate[] {
        return this.view?.members.filter((m) => m.id !== account?.id) ?? [];
    }

    public get leading(): boolean {
        return this.view !== null && this.view.members[0]?.id === account?.id;
    }

    public get online(): SquadMate[] {
        return this.view?.members.filter((m) => !m.offlineLeftMs) ?? [];
    }

    public get matesInZone(): SquadMate[] {
        return this.others.filter((m) => m.inZone !== null && !m.offlineLeftMs);
    }

    public get panelOpen(): boolean {
        return this.view !== null || this.opened;
    }

    /** What the main button does in an Expedition. */
    public get action(): "play" | "ready" | "unready" {
        if (!this.others.length || this.matesInZone.length) return "play";
        return this.me?.ready ? "unready" : "ready";
    }

    public get canStartNow(): boolean {
        return this.leading && this.action !== "play" && !this.startsAt;
    }

    public offlineLeft(mate: SquadMate, now: number): number {
        return Math.max(0, mate.offlineLeftMs - (now - this.receivedAt));
    }

    public errorAt(now: number): string {
        return now < this.errorUntil ? this.error : "";
    }

    public fail(text: string): void {
        this.error = text;
        this.errorUntil = performance.now() + ERROR_MS;
    }

    public clearError(): void {
        this.errorUntil = 0;
    }

    private readonly onVisibilityChange = (): void => {
        if (typeof document !== "undefined" && !document.hidden && this.timer && this.panelOpen) {
            this.readAt = 0;
            this.tick();
        }
    };

    /** The home page shows again. A squad may have been joined or left in the zone. */
    public arrive(): void {
        this.depart();
        this.startsAt = 0;
        void this.read();
        // Not tied to the frames: in a background tab, too, the player stays in his squad and leaves with it
        this.timer = window.setInterval(() => this.tick(), TICK_MS);
        if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
            document.addEventListener("visibilitychange", this.onVisibilityChange);
        }
    }

    public depart(): void {
        window.clearInterval(this.timer);
        this.timer = 0;
        if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
            document.removeEventListener("visibilitychange", this.onVisibilityChange);
        }
        this.changes++;
    }

    private tick(): void {
        const now = performance.now();
        this.notices = this.notices.filter((n) => now < n.until);
        if (this.startsAt && now >= this.startsAt) {
            this.startsAt = 0;
            if (this.me?.ready) {
                this.start();
                return;
            }
        }
        if (this.panelOpen && now >= this.readAt) void this.read();
    }

    private async read(): Promise<void> {
        if (this.reading) return;
        this.reading = true;
        const hiddenBackoff = typeof document !== "undefined" && document.hidden && !this.startsAt;
        this.readAt = performance.now() + (hiddenBackoff ? HIDDEN_POLL_MS : SQUAD.pollMs);
        const { changes } = this;
        try {
            const view = await requestSquad({ action: "read", name: this.playerName() });
            if (changes === this.changes) this.receive(view);
        } catch {
            // The next one tries again
        }
        this.reading = false;
    }

    private async send(body: SquadRequest): Promise<boolean> {
        const change = ++this.changes;
        this.clearError();
        try {
            const view = await requestSquad(body);
            if (change === this.changes) this.receive(view);
            return true;
        } catch (e) {
            this.fail(e instanceof Error && e.message === "squadAway" ? t("squad.away") : errorText(e));
            return false;
        }
    }

    private receive(view: SquadView | null): void {
        const before = this.view;
        const now = performance.now();
        this.receivedAt = now;
        this.view = view;
        // It stays 0 for a while after the start, so that nobody's page misses it; whoever is not ready stays at home
        const left = view?.startsInMs ?? null;
        this.startsAt = left === null || (left === 0 && !this.me?.ready) ? 0 : now + left;
        if (!before) return;
        this.announce(before, view);
        // Removed by the leader
        if (!view) this.opened = false;
    }

    private announce(before: SquadView, after: SquadView | null): void {
        if (!after) return this.say(t("squad.leftYou"));
        const has = (view: SquadView, id: string) => view.members.some((m) => m.id === id);
        for (const m of after.members) if (!has(before, m.id)) this.say(t("squad.joined", { name: mateName(m) }));
        for (const m of before.members) if (!has(after, m.id)) this.say(t("squad.left", { name: mateName(m) }));
        const [leader] = after.members;
        if (leader && leader.id !== before.members[0]?.id) {
            this.say(leader.id === account?.id ? t("squad.newLeaderYou") : t("squad.newLeader", { name: mateName(leader) }));
        }
        if (after.zone !== before.zone && !this.leading) this.say(t("squad.zoneChanged", { zone: zoneName(after.zone) }));
    }

    public notice(text: string): void {
        this.say(text);
    }

    private say(text: string): void {
        const rest = this.notices.filter((n) => n.text !== text);
        this.notices = [...rest, { text, until: performance.now() + NOTICE_MS }].slice(-3);
    }

    public create(zone: SquadZone): void {
        void this.send({ action: "create", name: this.playerName(), zone, open: this.open });
    }

    public join(code: string): void {
        void this.send({ action: "join", name: this.playerName(), code });
    }

    public async find(): Promise<void> {
        this.finding = true;
        await this.send({ action: "find", name: this.playerName() });
        this.finding = false;
    }

    public setOpen(open: boolean): void {
        this.open = open;
        if (!this.view || !this.leading) return;
        this.view = { ...this.view, open };
        void this.send({ action: "open", open });
    }

    /** Shows at once; if the server disagrees, the next read puts it right. */
    public setReady(ready: boolean): void {
        if (!this.view) return;
        this.view = { ...this.view, members: this.view.members.map((m) => (m === this.me ? { ...m, ready } : m)) };
        void this.send({ action: "ready", ready });
    }

    public startNow(): void {
        void this.send({ action: "start" });
    }

    public move(zone: SquadZone): Promise<boolean> {
        return this.send({ action: "move", zone });
    }

    public kick(mate: SquadMate): void {
        void this.send({ action: "kick", id: mate.id });
    }

    public leave(): void {
        this.opened = false;
        if (!this.view) return;
        if (this.others.length) this.say(t("squad.leftYou"));
        this.view = null;
        this.startsAt = 0;
        void this.send({ action: "leave" }).then((left) => {
            if (!left) void this.read();
        });
    }
}
