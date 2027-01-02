import { FRENZY } from "../../../shared/src/catalog/effects";
import { t } from "../i18n";
import type { DiepNetClient } from "../net/client";
import { ColorId } from "../protocol/constants";
import type { TankPreviewSource, TankSpriteCache } from "../render/geometry";
import { EDGE_CYAN, ownFrenzy } from "../render/frenzy";
import { fullHealth, healthParts, shareParts, type HealthParts } from "../render/health";
import { safeZoneTheme } from "./dungeonMap";
import { el, noFocus, setShown, setStyle, setText, toggleClass } from "../ui/arena/dom";
import { SILHOUETTES } from "../ui/arena/icons";
import { TankCanvas } from "../ui/arena/tankCanvas";
import { BarFill, HealthFill } from "../ui/components/bar";
import { getUiRenderContext } from "../ui/components/renderContext";
import { button, icon, setName } from "../ui/home/parts";
import { zoneName } from "../ui/home/squad";
import type { PanelId } from "../ui/panels";

/** How long the first click on × waits for the second one. */
const LEAVE_CONFIRM_MS = 3000;

export interface VitalsActions {
    onSettings(): void;
    onLore(): void;
    onBook(): void;
    onShop(): void;
    leave(): void;
}

/** Round tank portrait over the left end of a health bar with the name in it. */
class HealthCard {
    private readonly tank: TankCanvas;
    private readonly pointer = el("span", "vt-pointer", { hidden: true });
    private readonly fill = new HealthFill();
    private readonly name = el("span", "vt-name ol-thin", { dir: "auto" });
    private readonly lock = el("i", "vt-lock", { hidden: true });
    private readonly track = el("div", "vt-bar", {}, [this.fill.root, this.lock, this.name]);
    public readonly root: HTMLElement;

    public constructor(sprites: TankSpriteCache, className: string) {
        this.tank = new TankCanvas(sprites);
        this.root = el("div", `vt-card ${className}`, {}, [
            this.track,
            el("div", "vt-portrait", {}, [this.tank.el, this.pointer]),
        ]);
    }

    /** `size` is the portrait's in CSS pixels; `heading` is the direction to a mate in radians. */
    public update(name: string, parts: HealthParts, tank: TankPreviewSource | null, size: number, dpr: number, color: number = ColorId.Tank, heading?: number): void {
        const { palette } = getUiRenderContext();
        setText(this.name, name || t("hud.unnamed"));
        setStyle(this.track, "--track", palette.healthBarBg);
        this.fill.set(parts, palette.healthBarFg);
        toggleClass(this.track, "is-wild", parts.wild);
        setShown(this.lock, parts.locked > 0);
        if (parts.locked > 0) setStyle(this.track, "--locked", parts.locked.toFixed(4));
        this.tank.draw(tank, palette, size, dpr, size * 0.011, -Math.PI / 6, 0.5, true, size, color);
        setShown(this.pointer, heading !== undefined);
        if (heading !== undefined) setStyle(this.pointer, "transform", `rotate(${Math.round((heading * 180) / Math.PI)}deg)`);
    }
}

/** Stacks and time left of the Frenzy. Its place is kept while there can be one, so that nothing below it jumps. */
class FrenzyRow {
    private readonly stacks = Array.from({ length: FRENZY.stacks }, () => el("i", "vt-stack"));
    private readonly time = new BarFill(1, EDGE_CYAN, true);
    private readonly label = el("b", "vt-wild ol-thin");
    public readonly root = el("div", "vt-frenzy", { hidden: true }, [
        el("div", "vt-stacks", {}, this.stacks), el("div", "vt-frenzy-time", {}, [this.time.root]), this.label,
    ]);

    public update(possible: boolean, frenzy: ReturnType<typeof ownFrenzy>): void {
        setShown(this.root, possible);
        if (!possible) return;
        toggleClass(this.root, "is-on", frenzy !== null);
        if (!frenzy) return;
        for (const [i, stack] of this.stacks.entries()) toggleClass(stack, "is-on", i < frenzy.stacks);
        this.time.set(frenzy.left);
        setText(this.label, frenzy.stacks === FRENZY.stacks ? t("hud.outOfControl") : "");
    }
}

/** Top-left in-game florr icon strip (Settings, Lore, Bestiary, Shop, Exit ×) and own/squad health bars below it. */
export class Vitals {
    private readonly settingsBtn: HTMLButtonElement;
    private readonly loreBtn: HTMLButtonElement;
    private readonly bookBtn: HTMLButtonElement;
    private readonly shopBadge = el("span", "hm-corner-badge is-dot ol-thin", { hidden: true });
    private readonly shopBtn: HTMLButtonElement;
    private readonly leaveBtn = el("button", "ab ab-red vt-leave", { type: "button" });
    private readonly leaveSlot = el("span", "vt-leave-slot", {}, [this.leaveBtn]);
    private readonly own: HealthCard;
    private readonly frenzy = new FrenzyRow();
    private readonly mates: HealthCard[] = [];
    private readonly away: { root: HTMLElement; name: HTMLElement; zone: HTMLElement }[] = [];
    private readonly list = el("div", "vt-mates");
    private readonly ownParts = fullHealth();
    private readonly mateParts = fullHealth();
    private leaveUntil = 0;
    private leaveCombat = false;
    private cachedRightEdge = 8;
    private rightEdgeDirty = true;
    private rowShown = false;
    private lastTopInExpedition: boolean | null = null;
    private lastTopSettingsOpen: boolean | null = null;
    private lastTopActivePanel: PanelId | null | undefined = undefined;
    private lastTopCheckInDue: boolean | null = null;
    private lastTopDailyAlloy = -1;

    /** Top-left icon strip above the player's health bar. Never hidden when a top-left panel opens below it. */
    public readonly row: HTMLElement;
    public readonly root: HTMLElement;
    /** Pieces that an open panel may cover one by one (excludes `row` so top-row buttons stay clickable). */
    public readonly parts: readonly HTMLElement[];

    public constructor(
        private readonly net: DiepNetClient,
        private readonly sprites: TankSpriteCache,
        actions: VitalsActions
    ) {
        this.settingsBtn = button("hm-corner hm-top-btn is-settings", () => actions.onSettings(), [icon(SILHOUETTES.gear, "hm-sil")]);
        this.loreBtn = button("hm-corner hm-top-btn is-lore", () => actions.onLore(), [icon(SILHOUETTES.lore, "hm-sil")]);
        this.bookBtn = button("hm-corner hm-top-btn is-book", () => actions.onBook(), [icon(SILHOUETTES.book, "hm-sil")]);
        this.shopBtn = button("hm-corner hm-top-btn is-shop", () => actions.onShop(), [icon(SILHOUETTES.star, "hm-sil"), this.shopBadge]);

        this.row = el("div", "ah-top-row", { hidden: true }, [
            this.settingsBtn,
            this.loreBtn,
            this.bookBtn,
            this.shopBtn,
            this.leaveSlot,
        ]);
        this.own = new HealthCard(sprites, "is-own");
        this.root = el("div", "ah-vitals", { hidden: true }, [this.own.root, this.frenzy.root, this.list]);
        this.parts = [this.own.root, this.frenzy.root, this.list];
        noFocus(this.leaveBtn);
        this.leaveBtn.addEventListener("click", () => {
            if (!this.leaveUntil) return this.askToLeave(performance.now() + LEAVE_CONFIRM_MS);
            this.askToLeave(0);
            actions.leave();
        });
        if (typeof ResizeObserver !== "undefined") {
            const ro = new ResizeObserver(() => {
                this.rightEdgeDirty = true;
            });
            ro.observe(this.row);
            ro.observe(this.leaveBtn);
        }
        this.applyLocale();
    }

    /** Where the own bar ends, from the top of the HUD. */
    public get ownBottom(): number {
        return this.root.offsetTop + this.own.root.offsetHeight;
    }

    /** Right edge of the top-left strip so `#console-toggle` sits cleanly after × without colliding. */
    public get rightEdge(): number {
        if (this.row.hidden) return 8;
        if (this.rightEdgeDirty) {
            const w = this.row.offsetWidth;
            if (w <= 0) return 8;
            const extra = this.leaveUntil > 0 ? Math.max(0, this.leaveBtn.offsetWidth - this.leaveSlot.offsetWidth) : 0;
            this.cachedRightEdge = this.row.offsetLeft + w + extra + 8;
            this.rightEdgeDirty = false;
        }
        return this.cachedRightEdge;
    }

    public applyLocale(): void {
        setName(this.settingsBtn, t("menu.settings"));
        setName(this.loreBtn, t("panel.lore"));
        setName(this.bookBtn, `${t("book.title")} (J)`);
        setName(this.shopBtn, t("inventory.shop"));
        this.lastTopInExpedition = null;
        this.rightEdgeDirty = true;
        this.askToLeave(this.leaveUntil);
    }

    public syncTopButtons(
        inExpedition: boolean,
        settingsOpen: boolean,
        activePanel: PanelId | null,
        checkInDue: boolean,
        dailyAlloy: number
    ): void {
        if (
            inExpedition === this.lastTopInExpedition &&
            settingsOpen === this.lastTopSettingsOpen &&
            activePanel === this.lastTopActivePanel &&
            checkInDue === this.lastTopCheckInDue &&
            dailyAlloy === this.lastTopDailyAlloy
        ) {
            return;
        }
        if (inExpedition !== this.lastTopInExpedition) {
            this.rightEdgeDirty = true;
        }
        this.lastTopInExpedition = inExpedition;
        this.lastTopSettingsOpen = settingsOpen;
        this.lastTopActivePanel = activePanel;
        this.lastTopCheckInDue = checkInDue;
        this.lastTopDailyAlloy = dailyAlloy;

        setShown(this.loreBtn, inExpedition);
        setShown(this.bookBtn, inExpedition);
        setShown(this.shopBtn, inExpedition);
        this.settingsBtn.setAttribute("aria-expanded", String(settingsOpen));
        this.loreBtn.setAttribute("aria-expanded", String(activePanel === "lore"));
        this.bookBtn.setAttribute("aria-expanded", String(activePanel === "book"));
        this.shopBtn.setAttribute("aria-expanded", String(activePanel === "shop"));
        setShown(this.shopBadge, inExpedition && checkInDue);
        if (inExpedition) {
            setName(
                this.shopBtn,
                checkInDue ? `${t("inventory.shop")} · ${t("home.checkIn", { amount: dailyAlloy })}` : t("inventory.shop")
            );
        }
    }

    /** Until the given time × asks "Leave?", and the next click goes through. */
    private askToLeave(until: number): void {
        this.leaveUntil = until;
        const combat = until > 0 && Boolean(this.net.state.zone?.closed);
        this.leaveCombat = combat;
        this.rightEdgeDirty = true;
        toggleClass(this.leaveBtn, "is-asking", until > 0);
        toggleClass(this.leaveBtn, "is-combat", combat);
        const label = until ? t(combat ? "hud.leaveCombatConfirm" : "hud.leaveConfirm") : "×";
        setText(this.leaveBtn, label);
        this.leaveBtn.title = t("hud.leave");
        this.leaveBtn.setAttribute("aria-label", until ? label : t("hud.leave"));
    }

    /** `unitPx` is one em of the HUD. */
    public update(alive: boolean, now: number, dpr: number, unitPx: number): void {
        if (alive && !this.rowShown) this.rightEdgeDirty = true;
        this.rowShown = alive;
        setShown(this.row, alive);
        setShown(this.leaveSlot, alive);
        setShown(this.root, alive);
        if (this.leaveUntil && (!alive || now >= this.leaveUntil)) this.askToLeave(0);
        else if (this.leaveUntil && Boolean(this.net.state.zone?.closed) !== this.leaveCombat) this.askToLeave(this.leaveUntil);
        const { state } = this.net;
        const player = state.getPlayer();
        if (!alive || !player) return;

        const size = Math.round(2.75 * unitPx);
        this.own.update(player.name, healthParts(player, state, now, this.ownParts), this.net.getTankPreview(state.camera!.tank), size, dpr, player.color);
        this.frenzy.update(state.lockedHealth > 0, ownFrenzy(state, now));

        const mates = state.zone ? state.squad?.markers ?? [] : [];
        while (this.mates.length < mates.length) {
            const card = new HealthCard(this.sprites, "is-mate");
            this.mates.push(card);
            this.list.insertBefore(card.root, this.away[0]?.root ?? null);
        }
        for (const [i, card] of this.mates.entries()) {
            const mate = mates[i];
            setShown(card.root, Boolean(mate));
            if (!mate) continue;
            const heading = Math.atan2(mate.y - player.worldY, mate.x - player.worldX);
            const parts = shareParts(mate.health, mate.remainder, now, this.mateParts);
            card.update(mate.name, parts, this.net.getTankPreview(mate.build), Math.round(2.1 * unitPx), dpr, ColorId.Tank, heading);
        }
        const away = state.zone ? state.squad?.away ?? [] : [];
        while (this.away.length < away.length) {
            const name = el("span", "vt-away-name ol-thin", { dir: "auto" });
            const zone = el("span", "vt-away-zone ol-thin");
            const pill = el("div", "vt-away-pill", {}, [name, zone]);
            const root = el("div", "vt-card is-mate vt-away", {}, [pill]);
            this.away.push({ root, name, zone });
            this.list.append(root);
        }
        for (const [i, card] of this.away.entries()) {
            const mate = away[i];
            setShown(card.root, Boolean(mate));
            if (!mate) continue;
            const theme = safeZoneTheme(mate.zone);
            setText(card.name, mate.name || t("hud.unnamed"));
            setText(card.zone, zoneName(mate.zone));
            setStyle(card.zone, "--zc", theme.accent);
            setStyle(card.zone, "--zd", theme.accentDark);
        }
    }
}
