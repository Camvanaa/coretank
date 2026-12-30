import { ECONOMY, type WarpBannerId } from "../../../../shared/src";
import { EXPEDITION, parentZone } from "../../../../shared/src/catalog/expedition";
import type { ZoneId } from "../../../../shared/src/layeredMap";
import { zoneOpen } from "../../../../shared/src/story";
import type { SquadZone } from "../../../../shared/src/squad";
import { account, errorText, refreshAccount, submit } from "../../account";
import type { LoadoutStore } from "../../hangar/store";
import { effectiveStartCheckpoint } from "../../hud/worldMapMath";
import { SUPPORTED_LOCALES, getLocale, setLocale, t, type MessageKey } from "../../i18n";
import type { DiepNetClient } from "../../net/client";
import type { WorldRenderer } from "../../render/world";
import { requestZonesPack } from "../../render/zonesPack";
import { el, setShown, setStyle, setText, toggleClass } from "../arena/dom";
import { SILHOUETTES } from "../arena/icons";
import { ZONE_KEYS } from "../arena/settings";
import { flyAlloyBadge, pulseBalance } from "../components/alloyFly";
import { confirmDialog } from "../components/confirmDialog";
import { requestSandboxPack } from "../../hud/sandboxPack";
import { closePanel, openPanelId, type PanelId } from "../panels";
import { openStarter } from "../panels/starter";
import { HomeBackground } from "./background";
import { button, icon, setName, setPlaceholder } from "./parts";
import { ZoneRow } from "./rows";
import { HomeSquad, mateName, zoneName } from "./squad";
import { SquadPanel } from "./squadPanel";
import { StartMapPicker, formatStartLabel } from "./startMapPicker";
import { TankDeck } from "./tankDeck";

/** Connecting usually takes less; the line for it would only flash. */
const CONNECTING_MS = 600;
const coOp = (mode: string) => {
    if (!mode.startsWith("expedition/")) return false;
    const id = mode.slice("expedition/".length) as ZoneId;
    return !EXPEDITION.solo.includes(id) && !parentZone(id);
};

export interface HomeHost {
    openHangar(): void;
    openWarp(banner?: WarpBannerId): void;
    openSettings(): void;
    isSettingsOpen(): boolean;
    openPanel(id: PanelId): void;
    /** Something else has the screen or the keyboard. */
    isBusy(): boolean;
    /** The squad enters now, whatever is open. */
    closeOverlays(): void;
}

/** The same keys as in a match. */
const PANEL_KEYS: Readonly<Record<string, PanelId>> = { [ZONE_KEYS.bag]: "bag", [ZONE_KEYS.craft]: "craft", [ZONE_KEYS.book]: "book" };

type Corner = PanelId | "hangar" | "warp";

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

    private readonly zones: ZoneRow;
    private readonly deck: TankDeck;
    private readonly status = el("div", "ah-status ol-thin", { role: "status" });
    private readonly center: HTMLElement;

    private readonly squad: HomeSquad;
    private readonly squadPanel: SquadPanel;
    private readonly startPicker = new StartMapPicker();
    /** Optimistic start-checkpoint choice while `POST /api/account/start-checkpoint` is in flight. */
    private pendingStart: { readonly zone: ZoneId; readonly checkpoint: number } | null = null;

    private readonly settings = button("hm-corner hm-top-btn is-settings settings-open", () => this.host.openSettings(), [icon(SILHOUETTES.gear, "hm-sil")]);
    private readonly alloy = el("span", "alloy-balance-val ol-thin");
    private readonly alloyPill = el("div", "hm-alloy alloy-balance", {}, [icon(SILHOUETTES.alloy, "hm-alloy-ico"), this.alloy]);
    private alloyShown: number | undefined;
    private readonly essence = el("span", "alloy-balance-val ol-thin");
    private readonly essencePill = el("div", "hm-essence alloy-balance", { hidden: true }, [
        icon(SILHOUETTES.essence, "hm-alloy-ico"),
        this.essence,
    ]);
    private essenceShown: number | undefined;
    private readonly languages = SUPPORTED_LOCALES.map(({ code, nativeLabel }) => {
        const node = button("ab hm-lang-btn", () => setLocale(code, true), [nativeLabel]);
        node.dataset.lang = node.lang = code;
        if (code === "zh-CN") {
            node.addEventListener("pointerenter", () => requestSandboxPack());
            node.addEventListener("focus", () => requestSandboxPack());
        }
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
    /** Play was pressed before the server had answered. */
    private wantsPlay = false;
    private connectingSince = 0;
    /** Set when leaving an inside-only dungeon back to home so the status explains re-entering from the parent map. */
    private leftInsideZone: ZoneId | null = null;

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

        const corner = (id: Corner, hook: string, svg: string, key: string, run: () => void, badge?: HTMLElement, topRow = false) => button(
            `hm-corner${topRow ? " hm-top-btn" : ""} is-${id} ${hook}`,
            run,
            [icon(svg, "hm-sil"), ...(key ? [el("span", "hm-key ol-thin", { "aria-hidden": "true" }, [key])] : []), ...(badge ? [badge] : [])]
        );
        this.corners = {
            account: corner("account", "account-open", SILHOUETTES.account, "", () => this.toggle("account"), undefined, true),
            changelog: corner("changelog", "changelog-open", SILHOUETTES.changelog, "", () => this.toggle("changelog"), undefined, true),
            lore: corner("lore", "lore-open", SILHOUETTES.lore, "", () => this.toggle("lore"), undefined, true),
            book: corner("book", "bestiary-open", SILHOUETTES.book, "", () => this.toggle("book"), undefined, true),
            shop: corner("shop", "shop-open", SILHOUETTES.star, "", () => this.toggle("shop"), this.checkIn, true),
            bag: corner("bag", "inventory-open", SILHOUETTES.bag, "I", () => this.toggle("bag")),
            hangar: corner("hangar", "hangar-open", SILHOUETTES.wrench, "B", () => this.host.openHangar()),
            craft: corner("craft", "craft-open", SILHOUETTES.craft, "G", () => this.toggle("craft")),
            warp: corner("warp", "warp-open", SILHOUETTES.warp, "", () => this.openWarp()),
        };

        this.center = el("div", "hm-center", {}, [
            el("div", "hm-up", {}, [
                el("h1", "hm-title", {}, ["Core", el("b", "", {}, ["Tank"])]),
                el("div", "hm-play-row", {}, [this.name, this.main]),
            ]),
            el("div", "hm-slot", {}, [this.zones.root]),
            el("div", "hm-down", {}, [this.deck.root, this.status]),
            this.squadPanel.root,
        ]);
        this.root = el("section", "ah-layer ah-lobby", { "aria-label": "CoreTank" }, [
            this.center,
            el("div", "hm-tl", {}, [
                this.settings,
                this.corners.account,
                this.corners.changelog,
                this.corners.lore,
                this.corners.book,
                this.corners.shop,
                this.alloyPill,
                this.essencePill,
            ]),
            this.langSwitch,
            el("nav", "hm-bl", {}, [this.corners.bag, this.corners.hangar, this.corners.craft, this.corners.warp]),
        ]);
        this.root.inert = true;
        this.layers = [this.toasts, this.count];

        window.addEventListener("keydown", (e) => this.onKeyDown(e));
        this.applyLocale();
    }

    // What is chosen

    public get gamemode(): string {
        return this.net.homeGamemode;
    }

    public get playerName(): string {
        return this.name.value.slice(0, 16);
    }

    public get needsStarter(): boolean {
        return this.deck.needsStarter;
    }

    public noteLeftInsideZone(zone: ZoneId): void {
        if (parentZone(zone)) this.leftInsideZone = zone;
    }

    public connect(gamemode: string, room = ""): void {
        this.wantsPlay = false;
        this.connectingSince = 0;
        this.net.connect(gamemode, room);
    }

    /** Choosing what is already chosen connects again only when that had failed. */
    private choose(gamemode: string): void {
        this.leftInsideZone = null;
        if (gamemode === this.gamemode && this.net.status !== "disconnected") return;
        if (!coOp(gamemode) && this.squad.me?.ready) this.squad.setReady(false);
        this.connect(gamemode);
    }

    // Play

    /** The main button, or Enter. */
    public press(): void {
        this.net.sandboxError = "";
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
        if (this.net.currentGamemode === "sandbox" || this.host.isBusy() || openPanelId()) return false;
        const zone = this.squad.view?.zone ?? this.gamemode.slice("expedition/".length) as ZoneId;
        if (parentZone(zone)) {
            this.squad.notice(t("map.insideOnly"));
            return false;
        }
        if (coOp(this.gamemode) && !zoneOpen(zone, account?.story?.steps)) {
            this.squad.notice(t("map.firstForgeRequirement"));
            return false;
        }
        if (this.deck.needsStarter) openStarter();
        else if (this.deck.problem) this.host.openHangar();
        else return true;
        return false;
    }

    /** The squad can change its start zone between a read and the next frame. */
    private followSquad(): boolean {
        const zone = this.squad.view?.zone;
        if (!zone || parentZone(zone) || !coOp(this.gamemode) || this.gamemode === `expedition/${zone}` || !EXPEDITION.enabled.includes(zone)) return false;
        if (!zoneOpen(zone, account?.story?.steps)) return false;
        const pending = this.wantsPlay;
        this.connect(`expedition/${zone}`);
        this.wantsPlay = pending;
        return true;
    }

    private play(): void {
        this.leftInsideZone = null;
        this.followSquad();
        if (this.net.state.accepted) return this.spawn();
        this.wantsPlay = true;
        if (this.net.status === "disconnected") this.net.reconnect();
    }

    public spawn(name = this.playerName): void {
        const { state } = this.net;
        if (!state.accepted || state.isAlive() || state.isShowingDeathScreen() || state.isWaitingStart()) return;
        if (!this.canDeploy()) return;
        this.saveName();
        this.name.blur();
        if (this.net.currentGamemode.startsWith("expedition/")) requestZonesPack(true);
        this.net.sendSpawn(name.slice(0, 16), this.loadouts.getSelectedId()!);
    }

    public saveName(): void {
        try { window.localStorage.setItem("name", this.playerName); } catch {}
    }

    /** The server has let this page in. */
    public onAccept(): void {
        const sandbox = this.net.currentGamemode === "sandbox";
        this.loadouts.syncMode(!sandbox);
        if (sandbox) {
            this.saveName();
            // An invalid saved build can be repaired in the in-game hangar after spawning with the default.
            this.net.sendSpawn(this.playerName, this.deck.problem ? undefined : this.loadouts.getSpawnLoadout());
            return;
        }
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
        if (parentZone(zone)) return this.squad.notice(t("map.insideOnly"));
        if (!zoneOpen(zone, account?.story?.steps)) return this.squad.notice(t("map.firstForgeRequirement"));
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
        if (this.net.currentGamemode === "sandbox" || this.net.state.isAlive() || !coOp(this.gamemode)) return;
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
        if (id !== "changelog" && !account) return;
        if (account && !account.started && (id === "bag" || id === "craft" || id === "shop")) return openStarter();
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
        this.zones.applyLocale();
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
        setName(this.corners.account, t("account.title"));
        setName(this.corners.changelog, t("panel.changelog"));
        setName(this.corners.lore, t("panel.lore"));
        setName(this.corners.bag, `${t("inventory.title")} (I)`);
        setName(this.corners.craft, `${t("panel.craft")} (G)`);
        setName(this.corners.hangar, `${t("home.openHangar")} (B)`);
        setName(this.corners.warp, t("warp.entry"));
        setName(this.corners.book, `${t("book.title")} (J)`);
    }

    /** Public entry point for opening the Core Warp overlay from the home page or refactored home layouts. */
    public openWarp(banner?: WarpBannerId): void {
        if (this.host.isBusy()) return;
        if (account && !account.started) return openStarter();
        this.host.openWarp(banner);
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
        this.leftInsideZone = null;
        this.squad.depart();
        this.squad.notices = [];
        this.count.hidden = true;
        this.renderToasts();
        if (document.activeElement === this.name) this.name.blur();
    }

    /** Draws the page and its ground. `covered` while something else is open over it. */
    private lastCoveredTickAt = -Infinity;

    public update(ctx: CanvasRenderingContext2D, w: number, h: number, unit: number, dpr: number, now: number, covered: boolean): void {
        const { net, squad } = this;
        if (net.status === "disconnected") this.wantsPlay = false;

        const { gamemode } = this;
        const rawZone = gamemode.replace("expedition/", "") as SquadZone;
        const zone = (parentZone(rawZone) ?? rawZone) as SquadZone;
        if (this.followSquad()) return;

        // The middle of the page grows with the window, as long as the open squad panel still fits
        setStyle(this.root, "--k", Math.max(1, Math.min(1.45, unit / 13, h / 620, w / 900)).toFixed(3));
        const moved = this.background.paint(ctx, zone, w, h, dpr, now, covered);
        if (covered && !moved && !(coOp(gamemode) && squad.startsAt > 0) && now - this.lastCoveredTickAt < 250) {
            return;
        }
        if (covered) this.lastCoveredTickAt = now;
        this.deck.setColosseum(zone === "colosseum" && !this.deck.needsStarter);
        this.deck.update(now, unit, dpr, moved);

        const action = coOp(gamemode) ? squad.action : "play";
        setText(this.mainLabel, t(action === "play" ? "lobby.play" : action === "ready" ? "squad.ready" : "squad.unready"));
        const primaryMain = action !== "unready" && !this.deck.needsStarter;
        toggleClass(this.main, "ab-green", primaryMain);
        toggleClass(this.main, "ab-gray", !primaryMain);

        if (EXPEDITION.solo.includes(zone) && squad.opened && !squad.view) squad.opened = false;
        const panel = coOp(gamemode) && squad.panelOpen;
        toggleClass(this.center, "is-squad", panel);
        this.squadPanel.setOpen(panel);
        this.zones.root.inert = panel;
        this.zones.update(gamemode);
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
        if (net.sandboxError) text = net.sandboxError;
        else if (net.status === "disconnected") text = net.statusDetail || t("net.disconnected");
        else if (net.status !== "idle" && !net.state.accepted) {
            this.connectingSince ||= now;
            // Until then the reason for connecting again stays
            if (now - this.connectingSince < CONNECTING_MS) return;
            text = t("net.connecting");
            tone = "wait";
        } else {
            this.connectingSince = 0;
            if (net.state.lastLoadoutError) {
                text = net.state.lastLoadoutError;
            } else if (this.leftInsideZone) {
                const parent = parentZone(this.leftInsideZone);
                if (parent) {
                    text = t("home.returnFromInside", {
                        zone: t(`mode.${this.leftInsideZone}` as MessageKey),
                        parent: t(`mode.${parent}` as MessageKey),
                    });
                    tone = "info";
                }
            }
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
        const essence = account?.essence ?? 0;
        setShown(this.essencePill, essence > 0);
        if (essence !== this.essenceShown) {
            if (this.essenceShown !== undefined && essence > this.essenceShown) pulseBalance(this.essencePill);
            this.essenceShown = essence;
            setText(this.essence, String(essence));
            const label = t("account.essence", { amount: essence });
            this.essencePill.title = label;
            this.essencePill.setAttribute("aria-label", label);
        }
        this.settings.setAttribute("aria-expanded", String(this.host.isSettingsOpen()));
        for (const id of ["bag", "craft", "shop", "book", "lore", "account", "changelog"] as const) {
            this.corners[id].setAttribute("aria-expanded", String(openPanelId() === id));
        }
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
