import { ECONOMY, MatchPhase } from "../../../../shared/src";
import { EXPEDITION } from "../../../../shared/src/catalog/expedition";
import type { ZoneId } from "../../../../shared/src/layeredMap";
import type { SquadZone } from "../../../../shared/src/squad";
import { account, errorText, refreshAccount, submit } from "../../account";
import type { LoadoutStore } from "../../hangar/store";
import { effectiveStartCheckpoint } from "../../hud/worldMapMath";
import { SUPPORTED_LOCALES, getLocale, setLocale, t, type MessageKey } from "../../i18n";
import type { DiepNetClient } from "../../net/client";
import type { WorldRenderer } from "../../render/world";
import { el, setShown, setStyle, setText, toggleClass } from "../arena/dom";
import { SILHOUETTES } from "../arena/icons";
import { ZONE_KEYS } from "../arena/settings";
import { flyAlloyBadge, pulseBalance } from "../components/alloyFly";
import { confirmDialog } from "../components/confirmDialog";
import { closePanel, openPanelId, type PanelId } from "../panels";
import { openStarter } from "../panels/starter";
import { HomeBackground } from "./background";
import { button, icon, setName, setPlaceholder } from "./parts";
import { FfaRow, MODES, SandboxRow, TeamRow, ZoneRow, modeOf, type Mode } from "./rows";
import { HomeSquad, mateName, zoneName } from "./squad";
import { SquadPanel } from "./squadPanel";
import { StartMapPicker, formatStartLabel } from "./startMapPicker";
import { TankDeck } from "./tankDeck";

/** Connecting usually takes less; the line for it would only flash. */
const CONNECTING_MS = 600;
const coOp = (mode: string) => mode.startsWith("expedition/") && !EXPEDITION.solo.includes(mode.slice("expedition/".length));

export interface HomeHost {
    openHangar(): void;
    openSettings(): void;
    openPanel(id: PanelId): void;
    /** Something else has the screen or the keyboard. */
    isBusy(): boolean;
    /** The squad enters now, whatever is open. */
    closeOverlays(): void;
}

/** The same keys as in a match. */
const PANEL_KEYS: Readonly<Record<string, PanelId>> = { [ZONE_KEYS.bag]: "bag", [ZONE_KEYS.craft]: "craft", [ZONE_KEYS.book]: "book" };

type Corner = PanelId | "hangar";

/** The home page (#112): the title, name and Play, where to go, and the own tank. The rest is behind the corner buttons. */
export class HomePage {
    public readonly root: HTMLElement;
    /** Shown above everything else, also while the hangar covers the page. */
    public readonly layers: readonly HTMLElement[];

    private readonly name = el("input", "ah-name", {
        type: "text",
        maxlength: 16,
        autocomplete: "off",
        autocapitalize: "none",
        spellcheck: "false",
        enterkeyhint: "go",
    });
    private readonly mainLabel = el("span", "ah-play-label");
    private readonly main = button("ab ab-green ah-play", () => this.press(), [this.mainLabel]);
    private readonly modes = MODES.map((mode) => {
        const node = button("ab ah-mode", () => this.setMode(mode));
        node.dataset.mode = mode;
        return { mode, node };
    });
    private readonly modeRow = el("div", "hm-modes", { role: "group" }, this.modes.map(({ node }) => node));

    private readonly zones: ZoneRow;
    private readonly ffa: FfaRow;
    private readonly rows: Record<Mode, ZoneRow | FfaRow | TeamRow | SandboxRow>;
    private readonly deck: TankDeck;
    private readonly status = el("div", "ah-status ol-thin", { role: "status" });
    private readonly center: HTMLElement;

    private readonly squad: HomeSquad;
    private readonly squadPanel: SquadPanel;
    private readonly startPicker = new StartMapPicker();
    /** Optimistic start-checkpoint choice while `POST /api/account/start-checkpoint` is in flight. */
    private pendingStart: { readonly zone: ZoneId; readonly checkpoint: number } | null = null;

    private readonly settings = button("hm-corner is-settings settings-open", () => this.host.openSettings(), [icon(SILHOUETTES.gear, "hm-sil")]);
    private readonly alloy = el("span", "alloy-balance-val ol-thin");
    private readonly alloyPill = el("div", "hm-alloy alloy-balance", {}, [icon(SILHOUETTES.alloy, "hm-alloy-ico"), this.alloy]);
    private alloyShown: number | undefined;
    private readonly languages = SUPPORTED_LOCALES.map(({ code, nativeLabel }) => {
        const node = button("ab hm-lang-btn", () => setLocale(code, true), [nativeLabel]);
        node.dataset.lang = node.lang = code;
        return { code, node };
    });
    private readonly langSwitch = el("div", "hm-lang", { role: "group" }, this.languages.map(({ node }) => node));
    private readonly checkIn = el("span", "hm-corner-badge ol-thin");
    private readonly corners: Record<Corner, HTMLButtonElement>;

    private readonly toasts = el("div", "hm-toasts", { "aria-live": "polite" });
    private toastKey = "";
    private readonly countDigit = el("b", "ol");
    private readonly countText = el("span", "ol");
    private readonly count = el("div", "hm-count", { "aria-live": "assertive", hidden: true }, [
        el("div", "hm-count-card", {}, [this.countDigit, this.countText]),
    ]);

    private readonly background: HomeBackground;
    private shown = false;
    /** A mode chosen without connecting: 3v3 begins as soon as enough players are connected (#121). */
    private waiting = "";
    /** Play was pressed before the server had answered. */
    private wantsPlay = false;
    private connectingSince = 0;

    public constructor(
        private readonly net: DiepNetClient,
        private readonly loadouts: LoadoutStore,
        renderer: WorldRenderer,
        private readonly host: HomeHost
    ) {
        try { this.name.value = window.localStorage.getItem("name") ?? ""; } catch {}
        this.name.addEventListener("keydown", (e) => {
            if (e.key !== "Enter" || e.isComposing || e.keyCode === 229 || e.repeat) return;
            e.preventDefault();
            this.press();
        });

        const select = (gamemode: string) => this.choose(gamemode);
        this.zones = new ZoneRow(
            select,
            () => this.openStartPicker(),
            (zone) => this.startLabelFor(zone)
        );
        this.ffa = new FfaRow(select, loadouts);
        this.rows = {
            expedition: this.zones,
            ffa: this.ffa,
            "3v3": new TeamRow(net),
            sandbox: new SandboxRow(net, (code) => this.select("sandbox", code)),
        };
        this.deck = new TankDeck(loadouts, openStarter);
        this.background = new HomeBackground(renderer);

        this.squad = new HomeSquad(() => this.playerName, () => this.enterWithSquad());
        const page = this;
        this.squadPanel = new SquadPanel(this.squad, {
            get playerName() { return page.playerName; },
            get gear() { return page.deck.gear; },
            get zone() { return page.zones.zone; },
            startLabel: (zone) => page.startLabelFor(zone),
            openStartPicker: () => page.openStartPicker(),
            onClose: () => this.leaveSquad(),
            onStartNow: () => { if (this.canDeploy()) this.squad.startNow(); },
        });

        const corner = (id: Corner, hook: string, svg: string, key: string, run: () => void, badge?: HTMLElement) => button(
            `hm-corner is-${id} ${hook}`,
            run,
            [icon(svg, "hm-sil"), ...(key ? [el("span", "hm-key ol-thin", { "aria-hidden": "true" }, [`[${key}]`])] : []), ...(badge ? [badge] : [])]
        );
        this.corners = {
            bag: corner("bag", "inventory-open", SILHOUETTES.bag, "I", () => this.toggle("bag")),
            craft: corner("craft", "craft-open", SILHOUETTES.craft, "G", () => this.toggle("craft")),
            hangar: corner("hangar", "hangar-open", SILHOUETTES.wrench, "B", () => this.host.openHangar()),
            shop: corner("shop", "shop-open", SILHOUETTES.shop, "", () => this.toggle("shop"), this.checkIn),
            book: corner("book", "bestiary-open", SILHOUETTES.book, "J", () => this.toggle("book")),
        };

        this.center = el("div", "hm-center", {}, [
            el("div", "hm-up", {}, [
                el("h1", "hm-title", {}, ["Core", el("b", "", {}, ["Tank"])]),
                el("div", "hm-play-row", {}, [this.name, this.main]),
                this.modeRow,
            ]),
            el("div", "hm-slot", {}, MODES.map((mode) => this.rows[mode].root)),
            el("div", "hm-down", {}, [this.deck.root, this.status]),
            this.squadPanel.root,
        ]);
        this.root = el("section", "ah-layer ah-lobby", { "aria-label": "CoreTank" }, [
            this.center,
            el("div", "hm-tl", {}, [this.settings, this.alloyPill]),
            this.langSwitch,
            el("nav", "hm-bl", {}, [this.corners.bag, this.corners.craft, this.corners.hangar, this.corners.shop, this.corners.book]),
        ]);
        this.root.inert = true;
        this.layers = [this.toasts, this.count];

        window.addEventListener("keydown", (e) => this.onKeyDown(e));
        this.applyLocale();
    }

    // What is chosen

    /** The gamemode shown as selected: the connected one, unless this account must not connect to it yet. */
    public get gamemode(): string {
        return this.waiting || this.net.currentGamemode || "expedition/fields";
    }

    private get mode(): Mode {
        return modeOf(this.gamemode);
    }

    /** Where a player goes who leaves a 3v3 match. */
    public get ffaTarget(): string {
        return this.ffa.target;
    }

    public get playerName(): string {
        return this.name.value.slice(0, 16);
    }

    public get needsStarter(): boolean {
        return this.deck.needsStarter;
    }

    public connect(gamemode: string, room = ""): void {
        this.wantsPlay = false;
        this.connectingSince = 0;
        this.waiting = gamemode === "3v3" && !account?.started ? gamemode : "";
        if (!this.waiting) this.net.connect(gamemode, room);
    }

    /** Like `connect`, for a choice that ends the invitation the page was opened with. */
    public select(gamemode: string, room = ""): void {
        if (!coOp(gamemode) && this.squad.me?.ready) this.squad.setReady(false);
        const url = new URL(window.location.href);
        if (url.searchParams.has("room")) {
            url.searchParams.delete("room");
            window.history.replaceState(null, "", url.toString());
        }
        this.connect(gamemode, room);
    }

    /** Choosing what is already chosen connects again only when that had failed. */
    private choose(gamemode: string): void {
        if (gamemode !== this.gamemode || this.net.status === "disconnected") this.select(gamemode);
    }

    private setMode(mode: Mode): void {
        const target = mode === "expedition" ? `expedition/${this.zones.zone}` : mode === "ffa" ? this.ffa.target : mode;
        if (mode === this.mode) this.choose(this.gamemode);
        else this.choose(target);
    }

    // Play

    /** The main button, or Enter. */
    public press(): void {
        if (!this.canDeploy()) return;
        const { action } = this.squad;
        // Spawning anywhere else leaves the squad
        if (!coOp(this.gamemode) && this.squad.view) this.leaveSquad(() => this.play());
        else if (!coOp(this.gamemode) || action === "play") this.play();
        else this.squad.setReady(action === "ready");
    }

    /** Opens what is missing instead: the choice of a core, or the hangar with the loadout that has to be repaired. */
    private canDeploy(): boolean {
        // What is behind an open panel cannot be seen, so Enter does not start the game either
        if (this.host.isBusy() || openPanelId()) return false;
        if (this.deck.needsStarter) openStarter();
        else if (this.deck.problem) this.host.openHangar();
        else return true;
        return false;
    }

    /** The squad can change its start zone between a read and the next frame. */
    private followSquad(): boolean {
        const zone = this.squad.view?.zone;
        if (!zone || !coOp(this.gamemode) || this.gamemode === `expedition/${zone}` || !EXPEDITION.enabled.includes(zone)) return false;
        const pending = this.wantsPlay;
        this.connect(`expedition/${zone}`);
        this.wantsPlay = pending;
        return true;
    }

    private play(): void {
        this.followSquad();
        if (this.net.state.accepted) return this.spawn();
        this.wantsPlay = true;
        if (this.net.status === "disconnected") this.net.reconnect();
    }

    public spawn(name = this.playerName): void {
        const { state } = this.net;
        const phase = state.match?.phase;
        if (!state.accepted || state.isAlive() || state.isShowingDeathScreen() || state.isWaitingStart()) return;
        if (phase === MatchPhase.Countdown || phase === MatchPhase.Result || !this.canDeploy()) return;
        this.saveName();
        this.name.blur();
        this.net.sendSpawn(name.slice(0, 16), this.loadouts.owned ? this.loadouts.getSelectedId()! : this.loadouts.getSpawnLoadout());
    }

    public saveName(): void {
        try { window.localStorage.setItem("name", this.playerName); } catch {}
    }

    /** The server has let this page in. */
    public onAccept(): void {
        if (!this.wantsPlay || this.followSquad()) return;
        this.wantsPlay = false;
        this.spawn();
    }

    private startCheckpointFor(zone: ZoneId): number {
        const entry = account?.starts?.[zone];
        const saved = this.pendingStart?.zone === zone ? this.pendingStart.checkpoint : entry?.last;
        return effectiveStartCheckpoint(zone, entry?.open, saved, this.deck.unitLevel);
    }

    private startLabelFor(zone: ZoneId): string {
        const override = this.pendingStart?.zone === zone ? this.pendingStart.checkpoint : undefined;
        return formatStartLabel(zone, this.deck.unitLevel, override);
    }

    public openStartPicker(): void {
        if (this.host.isBusy()) return;
        const { view, leading } = this.squad;
        const lockedZone = view && !leading ? view.zone : null;
        const zone: ZoneId = lockedZone ?? (view ? view.zone : this.zones.coopZone);
        this.startPicker.open({
            zone,
            checkpoint: this.startCheckpointFor(zone),
            unitLevel: this.deck.unitLevel,
            lockedZone,
            onPick: (pickedZone, checkpoint) => void this.pickStartCheckpoint(pickedZone, checkpoint),
        });
    }

    private async pickStartCheckpoint(zone: ZoneId, checkpoint: number): Promise<void> {
        const { view, leading } = this.squad;
        if (view && !leading && zone !== view.zone) return;
        this.pendingStart = { zone, checkpoint };
        if (view && leading && zone !== view.zone) {
            void this.squad.move(zone);
        }
        if (!view || leading) {
            this.choose(`expedition/${zone}`);
        }
        try {
            await submit("start-checkpoint", { zone, checkpoint });
        } catch (e) {
            this.squad.notice(errorText(e));
        } finally {
            if (this.pendingStart?.zone === zone && this.pendingStart.checkpoint === checkpoint) {
                this.pendingStart = null;
            }
        }
    }

    private enterWithSquad(): void {
        if (this.net.state.isAlive() || !coOp(this.gamemode)) return;
        this.startPicker.close();
        this.host.closeOverlays();
        this.play();
    }

    // Squad

    /** × on the panel, and playing outside co-op: after a question if others are in it. */
    private leaveSquad(then: () => void = () => {}): void {
        const { squad } = this;
        const leave = () => {
            squad.leave();
            then();
        };
        const [next] = squad.others;
        if (!next) return leave();
        confirmDialog({
            title: t("squad.askLeave"),
            text: squad.leading ? t("squad.askLeaveLeader", { name: mateName(next) }) : t("squad.askLeaveMember"),
            ok: t("squad.leave"),
            cancel: t("squad.stay"),
        }, leave);
    }

    // Corner buttons

    private toggle(id: PanelId): void {
        if (openPanelId() === id) return closePanel();
        if (!account) return;
        if (!account.started && id !== "book") return openStarter();
        this.host.openPanel(id);
        if (id === "shop") void this.collect();
    }

    /** The daily Alloy comes with opening the shop. */
    private async collect(): Promise<void> {
        if (!this.checkInDue) return;
        try {
            await submit("check-in", {});
            flyAlloyBadge(this.corners.shop, this.alloyPill, ECONOMY.dailyAlloy);
        } catch {
            // Collected on another device, for example; the badge follows the account
            await refreshAccount().catch(() => {});
        }
    }

    private get checkInDue(): boolean {
        return Boolean(account?.started) && (account!.nextCheckIn === null || Date.now() >= account!.nextCheckIn);
    }

    private onKeyDown(e: KeyboardEvent): void {
        if (!this.shown || e.defaultPrevented || e.isComposing || e.repeat || e.ctrlKey || e.altKey || e.metaKey || this.host.isBusy()) return;
        if (e.target instanceof HTMLInputElement) {
            if (e.key === "Escape") e.target.blur();
            return;
        }
        if (e.key === "Escape") {
            if (!coOp(this.gamemode) || !this.squad.panelOpen) return;
            e.preventDefault();
            this.leaveSquad();
            return;
        }
        const id = PANEL_KEYS[e.code];
        if (!id) return;
        e.preventDefault();
        this.toggle(id);
    }

    // Drawing

    public applyLocale(): void {
        setPlaceholder(this.name, t("lobby.called"));
        this.name.setAttribute("aria-label", t("lobby.nicknameLabel"));
        this.modeRow.setAttribute("aria-label", t("lobby.modeGroup"));
        for (const { mode, node } of this.modes) setText(node, t(`mode.${mode}` as MessageKey));
        for (const mode of MODES) this.rows[mode].applyLocale();
        this.squadPanel.applyLocale();
        this.startPicker.applyLocale();
        this.deck.refresh();
        this.langSwitch.setAttribute("aria-label", t("lang.label"));
        for (const { code, node } of this.languages) {
            const on = code === getLocale();
            toggleClass(node, "ab-blue", on);
            toggleClass(node, "ab-gray", !on);
            node.setAttribute("aria-pressed", String(on));
        }
        setName(this.settings, t("menu.settings"));
        setName(this.corners.bag, `${t("inventory.title")} (I)`);
        setName(this.corners.craft, `${t("panel.craft")} (G)`);
        setName(this.corners.hangar, `${t("home.openHangar")} (B)`);
        setName(this.corners.book, `${t("book.title")} (J)`);
    }

    public setShown(shown: boolean): void {
        if (shown === this.shown) return;
        this.shown = shown;
        toggleClass(this.root, "is-on", shown);
        this.wantsPlay = false;
        if (shown) {
            this.background.reset();
            this.squad.arrive();
            return;
        }
        closePanel();
        this.startPicker.close();
        this.squad.depart();
        this.squad.notices = [];
        this.count.hidden = true;
        this.renderToasts();
        if (document.activeElement === this.name) this.name.blur();
    }

    /** Draws the page and its ground. `covered` while something else is open over it. */
    public update(ctx: CanvasRenderingContext2D, w: number, h: number, unit: number, dpr: number, now: number, covered: boolean): void {
        const { net, squad } = this;
        // The first starter core has just been chosen
        if (this.waiting && account?.started) this.connect(this.waiting);
        if (net.status === "disconnected") this.wantsPlay = false;

        const { gamemode, mode } = this;
        const expedition = mode === "expedition";
        const zone = gamemode.replace("expedition/", "") as SquadZone;
        if (this.followSquad()) return;

        // The middle of the page grows with the window, as long as the open squad panel still fits
        setStyle(this.root, "--k", Math.max(1, Math.min(1.45, unit / 13, h / 620, w / 900)).toFixed(3));
        const moved = this.background.paint(ctx, expedition ? zone : null, w, h, dpr, now, covered);
        this.deck.setColosseum(expedition && zone === "colosseum" && !this.deck.needsStarter);
        this.deck.update(now, unit, dpr, moved);

        const action = coOp(gamemode) ? squad.action : "play";
        setText(this.mainLabel, t(action === "play" ? "lobby.play" : action === "ready" ? "squad.ready" : "squad.unready"));
        toggleClass(this.main, "ab-green", action !== "unready");
        toggleClass(this.main, "ab-gray", action === "unready");

        if (expedition && EXPEDITION.solo.includes(zone) && squad.opened && !squad.view) squad.opened = false;
        const panel = coOp(gamemode) && squad.panelOpen;
        toggleClass(this.center, "is-squad", panel);
        this.squadPanel.setOpen(panel);
        toggleClass(this.squadPanel.root, "is-away", !expedition);
        this.squadPanel.root.inert = !expedition;

        for (const { mode: id, node } of this.modes) {
            const on = id === mode;
            toggleClass(node, "ab-blue", on);
            toggleClass(node, "ab-gray", !on);
            node.setAttribute("aria-pressed", String(on));
            const { root } = this.rows[id];
            toggleClass(root, "is-on", on);
            root.inert = !on || panel;
        }
        this.rows[mode].update(gamemode, now);
        if (expedition) {
            this.squadPanel.update(now, unit, dpr);
            if (this.startPicker.isOpen) {
                const lockedZone = squad.view && !squad.leading ? squad.view.zone : null;
                const activeZone: ZoneId = lockedZone ?? (squad.view ? squad.view.zone : this.zones.coopZone);
                this.startPicker.updateOptions({
                    zone: activeZone,
                    checkpoint: this.startCheckpointFor(activeZone),
                    unitLevel: this.deck.unitLevel,
                    lockedZone,
                    onPick: (pickedZone, checkpoint) => void this.pickStartCheckpoint(pickedZone, checkpoint),
                });
            }
        }

        this.updateStatus(now);
        this.updateCorners();
        this.renderToasts();
        const counting = coOp(gamemode) && squad.startsAt > 0;
        setShown(this.count, counting);
        if (counting) {
            const sec = Math.max(1, Math.ceil((squad.startsAt - now) / 1000));
            if (this.countDigit.textContent !== String(sec)) {
                setText(this.countDigit, String(sec));
                this.countDigit.getAnimations().forEach((a) => { a.currentTime = 0; a.play(); });
            }
            setText(this.countText, t("squad.countdown", { sec, zone: zoneName(squad.view!.zone) }));
        }
    }

    private updateStatus(now: number): void {
        const { net } = this;
        let text = "";
        let tone = "bad";
        if (net.status === "disconnected") text = net.statusDetail || t("net.disconnected");
        else if (net.status !== "idle" && !net.state.accepted) {
            this.connectingSince ||= now;
            // Until then the reason for connecting again stays
            if (now - this.connectingSince < CONNECTING_MS) return;
            text = t("net.connecting");
            tone = "wait";
        } else {
            this.connectingSince = 0;
            text = net.state.lastLoadoutError;
        }
        setText(this.status, text);
        if (this.status.dataset.tone !== tone) this.status.dataset.tone = tone;
    }

    private updateCorners(): void {
        const alloy = account?.alloy;
        if (alloy !== this.alloyShown) {
            if (alloy !== undefined && this.alloyShown !== undefined && alloy > this.alloyShown) pulseBalance(this.alloyPill);
            this.alloyShown = alloy;
            setText(this.alloy, String(alloy ?? ""));
        }
        for (const id of ["bag", "craft", "shop", "book"] as const) this.corners[id].setAttribute("aria-expanded", String(openPanelId() === id));
        const due = this.checkInDue;
        setShown(this.checkIn, due);
        setText(this.checkIn, `+${ECONOMY.dailyAlloy}`);
        setName(this.corners.shop, due ? `${t("inventory.shop")} · ${t("home.checkIn", { amount: ECONOMY.dailyAlloy })}` : t("inventory.shop"));
    }

    private renderToasts(): void {
        const { notices } = this.squad;
        const key = notices.map((n) => n.until).join();
        if (key === this.toastKey) return;
        const known = this.toastKey.split(",");
        this.toastKey = key;
        this.toasts.replaceChildren(
            ...notices.map((n) => el("div", `hm-toast ol-thin${known.includes(String(n.until)) ? "" : " is-new"}`, {}, [n.text]))
        );
    }
}
