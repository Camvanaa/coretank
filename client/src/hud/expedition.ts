import {
    CORE_BY_ID,
    LEVELS,
    RARITIES,
    TALENTS,
    TALENT_NODES,
    type Rarity,
} from "../../../shared/src";
import { EXPEDITION, type BossKind } from "../../../shared/src/catalog/expedition";
import type { ZoneState } from "../../../shared/src/expedition";
import { zoneMap } from "../../../shared/src/zoneMap";
import { account, adoptUnit, errorText, readBestiary, refreshAccount, updateAccount } from "../account";
import { closeBestiaryOverlay, isBestiaryDocked, openBestiaryOverlay } from "../bestiary";
import { formatMobName, t, type MessageKey } from "../i18n";
import { closeInventoryOverlay, isInventoryDocked, updateInventoryOverlay } from "../inventory";
import type { DiepNetClient } from "../net/client";
import { resolveZoneId } from "../render/zoneTheme";
import { closeButton, el, isTouch, noFocus, setShown, setStyle, setText, toggleClass, withIcon } from "../ui/arena/dom";
import { ICONS } from "../ui/arena/icons";
import { ZONE_KEYS, formatKeyCode } from "../ui/arena/settings";
import { BarFill } from "../ui/components/bar";
import { rarityTextColor } from "../ui/components/barrelCell";
import { getUiRenderContext } from "../ui/components/renderContext";
import { closeFieldGear, fieldGear, isFieldGearOpen, tickFieldGear } from "./fieldGear";

const BOSS_HALL_MARGIN = 650; // Show Boss healthbar at Boss hall gate or while Boss is in view
const BOSS_BANNER_DURATION_MS = 4500;

type PanelId = keyof typeof ZONE_KEYS;

/** The column at the bottom left, from top to bottom. Each button opens a panel beside it, one at a time. */
const PANELS: readonly { id: PanelId; className: string; icon: string; label: MessageKey }[] = [
    { id: "bag", className: "zone-bag-open", icon: ICONS.bag, label: "inventory.title" },
    { id: "gear", className: "zone-gear-open", icon: ICONS.wrench, label: "gear.title" },
    { id: "stats", className: "zone-stat-toggle", icon: ICONS.stats, label: "zone.statsTitle" },
    { id: "book", className: "bestiary-open", icon: ICONS.book, label: "book.title" },
];

function splitTalentLabel(raw: string): { name: string; desc: string } {
    const colon = raw.search(/[:：]/);
    if (colon < 0) return { name: raw, desc: "" };
    return {
        name: raw.slice(0, colon).trim(),
        desc: raw.slice(colon + 1).trim(),
    };
}

export class ExpeditionHud {
    /** ArenaHud puts it under the minimap. */
    public readonly title = el("div", "zone-title ol", { hidden: true });
    private readonly buttons = new Map<PanelId, { btn: HTMLButtonElement; key: HTMLElement }>();
    private readonly column = el("nav", "zone-column");
    private readonly pointsBadge = el("span", "zone-badge ol-thin", { hidden: true });

    private readonly bossName = el("span", "zone-boss-name ol-thin");
    private readonly bossPhase = el("span", "zone-boss-phase ol-thin");
    private readonly bossFill = new BarFill();
    private readonly bossTicks = el("span", "zone-boss-ticks");
    private readonly bossPct = el("span", "zone-boss-pct ol-thin");
    private readonly bossTrack = el("div", "zone-boss-track", { role: "progressbar", "aria-valuemin": "0" }, [
        this.bossFill.root,
        this.bossTicks,
        this.bossPct,
    ]);
    public readonly bossBar = el("div", "zone-boss", { hidden: true }, [
        el("div", "zone-boss-head", {}, [withIcon(el("span", "zone-boss-icon"), ICONS.boss), this.bossName, this.bossPhase]),
        this.bossTrack,
    ]);
    private readonly bossBanner = el("div", "zone-boss-banner", { hidden: true });

    private readonly talentsPopup = el("div", "zone-talents", { hidden: true });

    private readonly statBody = el("div", "zone-stat-body");
    private readonly statError = el("div", "zone-stat-err ol-thin", { role: "alert", hidden: true });
    private readonly xpProgress = el("progress", "zone-xp-sr", { max: "1", value: "0" });


    public readonly root: HTMLElement;
    public readonly statPanel = el("section", "zone-panel zone-stat-panel", { hidden: true });
    /** Parts an open in-game panel may cut through; ArenaHud hides the ones it touches. */
    public readonly parts: readonly HTMLElement[];

    private boss?: typeof this.net.state.zoneBoss;
    private announcedBossKey = "";
    private bossBannerUntil = 0;
    private squad?: typeof this.net.state.squad;
    private previous?: ZoneState;
    private statsOpen = false;
    private shownPanel: PanelId | null = null;
    private bagCollected = 0;
    private nextBagRead = 0;
    private busy = false;
    /** Set between leaving the zone and the answer from the home page connection. */
    private leaving = false;
    private wasVisible = false;

    constructor(
        private readonly net: DiepNetClient,
        private readonly blocked: () => boolean,
        /** Whether the player has put a skill or the auto turret on this key, which then wins. */
        private readonly isBound: (code: string) => boolean
    ) {
        for (const { id, className, icon } of PANELS) {
            const key = el("span", "zone-btn-key ol-thin", { "aria-hidden": "true" });
            const btn = withIcon(el("button", `ai zone-btn is-${id} ${className}`, { type: "button" }, [key]), icon);
            if (id === "stats") btn.append(this.pointsBadge);
            noFocus(btn);
            btn.addEventListener("click", () => this.toggle(id));
            this.buttons.set(id, { btn, key });
            this.column.append(btn);
        }
        this.syncButtons();
        this.statPanel.append(this.statBody, this.statError);

        this.root = el("div", "zone-hud", { hidden: true }, [
            this.xpProgress,
            this.column,
            this.statPanel,
            this.bossBar,
            this.bossBanner,
            this.talentsPopup,
        ]);

        this.parts = [
            this.column,
            this.bossBar,
            this.bossBanner,
            this.talentsPopup,
        ];

        window.addEventListener("keydown", (e) => this.onKeyDown(e));
    }

    private onKeyDown(e: KeyboardEvent): void {
        if (
            this.root.hidden ||
            this.blocked() ||
            e.defaultPrevented ||
            e.repeat ||
            e.ctrlKey ||
            e.altKey ||
            e.metaKey ||
            e.target instanceof HTMLInputElement
        ) {
            return;
        }
        const panel = PANELS.find(({ id }) => ZONE_KEYS[id] === e.code);
        if (panel && !this.isBound(e.code)) {
            e.preventDefault();
            this.toggle(panel.id);
            return;
        }
        if (e.key === "Escape" && this.statsOpen) {
            e.preventDefault();
            this.toggle("stats");
            return;
        }
        // There, the digits choose a loadout
        if (isFieldGearOpen()) return;
        // Talent two-card choice takes priority for keys 1 / 2 when visible
        if (!this.talentsPopup.hidden && (e.key === "1" || e.key === "2")) {
            const btn = this.talentsPopup.querySelectorAll<HTMLButtonElement>("button")[Number(e.key) - 1];
            if (btn) {
                e.preventDefault();
                btn.click();
                return;
            }
        }
        if (/^[1-8]$/.test(e.key) && this.canRaise(Number(e.key) - 1)) {
            e.preventDefault();
            this.raise(Number(e.key) - 1);
        }
    }

    public get isPanelOpen(): boolean {
        return this.openPanel() !== null;
    }

    private openPanel(): PanelId | null {
        if (isInventoryDocked()) return "bag";
        if (isBestiaryDocked()) return "book";
        if (isFieldGearOpen()) return "gear";
        return this.statsOpen ? "stats" : null;
    }

    public closePanels(): void {
        if (isInventoryDocked()) closeInventoryOverlay();
        if (isBestiaryDocked()) closeBestiaryOverlay();
        closeFieldGear();
        this.statsOpen = false;
        this.syncPanels();
    }

    private toggle(id: PanelId): void {
        const open = this.openPanel();
        this.closePanels();
        if (open === id) return;
        if (id === "bag") fieldGear(this.net, true);
        else if (id === "gear") fieldGear(this.net, false);
        else if (id === "book") {
            openBestiaryOverlay(readBestiary, resolveZoneId(this.net.state.serverGamemode) ?? "all", true, account?.bestiary);
        } else this.statsOpen = true;
        this.syncPanels();
    }

    /** Panels also close by themselves (Escape, their ×), so this runs every frame. */
    private syncPanels(): void {
        setShown(this.statPanel, this.statsOpen);
        const open = this.openPanel();
        if (open === this.shownPanel) return;
        this.shownPanel = open;
        for (const [id, { btn }] of this.buttons) btn.setAttribute("aria-expanded", String(id === open));
        const hud = this.root.parentElement;
        if (hud) toggleClass(hud, "has-dock", open !== null);
    }

    /** What is collected while the bag is open appears in it, with at most one read per second. */
    private syncBag(now: number): void {
        const { collected } = this.net.state.groundDrops;
        if (collected === this.bagCollected || now < this.nextBagRead) return;
        this.bagCollected = collected;
        if (this.shownPanel !== "bag") return;
        this.nextBagRead = now + 1000;
        refreshAccount().then(() => updateInventoryOverlay(account!), () => {});
    }

    /** Names and keys on the buttons, again after a change of language or key bindings. */
    public syncButtons(): void {
        for (const { id, label } of PANELS) {
            const { btn, key } = this.buttons.get(id)!;
            const code = ZONE_KEYS[id];
            const name = this.isBound(code) ? "" : formatKeyCode(code);
            setText(key, name && `[${name}]`);
            btn.title = name ? `${t(label)} [${name}]` : t(label);
            btn.setAttribute("aria-label", t(label));
        }
    }

    public applyLocale(): void {
        this.syncButtons();
        this.previous = undefined;
        this.boss = undefined;
        this.squad = undefined;
    }

    /** Before the player leaves for the home page: it shows the unit as the zone last reported it. */
    public beforeLeaving(): void {
        const unit = this.net.state.zone?.unit;
        if (!unit) return;
        closeInventoryOverlay();
        closeBestiaryOverlay();
        adoptUnit(unit);
        this.leaving = true;
    }

    private notice(text: string, channel: 0 | 2): void {
        const messages = this.net.state.chatMessages;
        messages.push({
            name: t("zone.system"),
            channel,
            kind: 0,
            anchor: 0,
            teammate: false,
            receivedAtMs: performance.now(),
            text,
        });
        if (messages.length > 50) messages.shift();
    }

    private isBossRelevantToPlayer(
        boss: NonNullable<typeof this.net.state.zoneBoss>,
        playerX: number,
        playerY: number
    ): boolean {
        const map = zoneMap(this.net.state.serverGamemode);
        const { hall } = map;
        const nearHall =
            Math.abs(playerX - hall.x) <= hall.w + BOSS_HALL_MARGIN &&
            Math.abs(playerY - hall.y) <= hall.h + BOSS_HALL_MARGIN;
        if (nearHall) return true;

        // Also show if the Boss entity itself is currently within view
        const prefix = `mob:${boss.kind}:`;
        for (const ent of this.net.state.entityList) {
            if (ent.name?.startsWith(prefix) && ent.renderOpacity > 0.02) {
                if (Math.hypot(ent.worldX - playerX, ent.worldY - playerY) <= 2200) return true;
            }
        }
        return false;
    }

    private renderBossBar(boss: NonNullable<typeof this.net.state.zoneBoss>): void {
        const { color } = RARITIES[boss.rarity] ?? RARITIES[0];
        const ratio = boss.max > 0 ? Math.max(0, Math.min(1, boss.hp / boss.max)) : 0;
        const thresholds =
            boss.rarity === 7
                ? EXPEDITION.citadel.superThresholds
                : EXPEDITION.bosses[boss.kind as BossKind]?.thresholds ?? [];
        if (this.bossTicks.childElementCount !== thresholds.length) {
            this.bossTicks.replaceChildren(...thresholds.map(() => el("i")));
        }
        thresholds.forEach((pct, i) => setStyle(this.bossTicks.children[i] as HTMLElement, "left", `${pct}%`));

        setText(this.bossName, formatMobName(boss.kind, boss.rarity));
        setStyle(this.bossName, "color", rarityTextColor(boss.rarity as Rarity));
        setText(this.bossPhase, t("zone.phase", { phase: boss.phase }));
        this.bossFill.set(ratio, color);
        setText(this.bossPct, `${Math.ceil(ratio * 100)}%`);
        this.bossTrack.setAttribute("aria-valuemax", String(Math.round(boss.max)));
        this.bossTrack.setAttribute("aria-valuenow", String(Math.round(boss.hp)));
        setStyle(this.bossBar, "--bc", color);
    }

    private showBossBanner(boss: NonNullable<typeof this.net.state.zoneBoss>, now: number): void {
        const name = formatMobName(boss.kind, boss.rarity);
        const title = el("span", "zone-boss-banner-kicker ol-thin", {}, [t("zone.bossBannerTitle")]);
        const msg = el("span", "zone-boss-banner-msg ol", {}, [t("zone.boss", { name })]);
        msg.style.color = rarityTextColor(boss.rarity as Rarity);
        this.bossBanner.style.setProperty("--bc", RARITIES[boss.rarity]?.color ?? "#f14e54");
        this.bossBanner.replaceChildren(
            withIcon(el("span", "zone-boss-banner-icon"), ICONS.boss),
            el("div", "zone-boss-banner-text", {}, [title, msg])
        );
        this.bossBanner.hidden = false;
        this.bossBannerUntil = now + BOSS_BANNER_DURATION_MS;
        // Phones stack the chat log under the banner
        const hud = this.root.parentElement;
        if (hud) setStyle(hud, "--zone-banner-h", `${this.bossBanner.offsetHeight}px`);
    }

    /** The chat log and the field gear sit outside this HUD, so the shared root carries what they must clear. */
    private syncBossClasses(): void {
        const hud = this.root.parentElement;
        if (!hud) return;
        toggleClass(hud, "has-zone-boss", !this.bossBar.hidden);
        toggleClass(hud, "has-zone-banner", !this.bossBanner.hidden);
    }

    private updateSquad(): void {
        const { squad } = this.net.state;
        if (squad === this.squad) return;
        this.squad = squad;
        for (const event of squad?.events.splice(0) ?? []) {
            this.notice(
                t(`squad.${event.type}`, { name: event.name || t("hud.unnamed"), level: event.level ?? 0 }),
                2
            );
        }
    }

    private async submit(action: string, data: object): Promise<void> {
        const { zone } = this.net.state;
        if (this.busy || !zone) return;
        this.busy = true;
        this.statError.hidden = true;
        try {
            await updateAccount(action, { unit: zone.unit.id, ...data });
            this.net.refreshGear();
        } catch (e) {
            this.statError.textContent = errorText(e);
            this.statError.hidden = false;
        } finally {
            this.busy = false;
        }
    }

    private canRaise(stat: number, unit = this.net.state.zone?.unit): boolean {
        return Boolean(unit && unit.unspent > 0 && unit.stats[stat] < CORE_BY_ID[unit.core].statCaps[stat]);
    }

    private raise(stat: number): void {
        void this.submit("allocate", { stat, count: 1 });
    }

    private renderStatPanel(state: ZoneState): void {
        const { unit, choices } = state;
        const { palette } = getUiRenderContext();
        setShown(this.pointsBadge, unit.unspent > 0);
        setText(this.pointsBadge, String(unit.unspent));
        const maxXp = LEVELS[unit.level - 1]?.xp ?? 0;
        this.xpProgress.max = maxXp || 1;
        this.xpProgress.value = maxXp ? unit.xp : 1;

        const header = el("div", "zone-stat-head", {}, [
            el("span", "zone-stat-title ol-thin", {}, [t("zone.statsTitle")]),
            ...(unit.unspent > 0
                ? [el("span", "zone-unspent-pill ol-thin", {}, [t("zone.unspentBadge", { count: unit.unspent })])]
                : []),
            closeButton("zone-stat-close", () => this.toggle("stats")),
        ]);

        const list = el("div", "zone-stats");
        unit.stats.forEach((n, i) => {
            const cap = CORE_BY_ID[unit.core].statCaps[i];
            const name = t(`stat.${i}` as MessageKey);
            const color = palette.statColors[7 - i] || "#85ff43";
            const canAdd = this.canRaise(i, unit);

            const divs: HTMLElement[] = [];
            for (let s = 0; s < cap; s++) {
                divs.push(el("i", ""));
            }

            const btn = el(
                "button",
                `zone-stat-row${canAdd ? " is-ready" : ""}${n >= cap ? " is-max" : ""}`,
                {
                    type: "button",
                    "data-field-stat": String(i),
                    title: t("unit.permanent", { name }),
                    disabled: !canAdd,
                },
                [
                    el("kbd", "zone-stat-key", {}, [String(i + 1)]),
                    el("span", "zone-stat-bar-wrap", {}, [
                        new BarFill(cap > 0 ? n / cap : 0).root,
                        el("span", "zone-stat-dividers", {}, divs),
                        el("span", "zone-stat-lbl ol", {}, [name]),
                    ]),
                    el("span", "zone-stat-cnt ol-thin", {}, [`${n}/${cap}`]),
                    el("span", "zone-stat-plus ol-thin", {}, ["+"]),
                ]
            );
            setStyle(btn, "--c", color);
            noFocus(btn);
            btn.addEventListener("click", () => this.raise(i));
            list.append(btn);
        });

        this.statBody.replaceChildren(header, list);

        // Talent two-card popup (upper-middle, colored with matching stat color, clickable or keys 1/2)
        if (choices.length > 0) {
            const node = TALENT_NODES.find((nd) => nd.choices.includes(choices[0]));
            const statIdx = node?.stat ?? 0;
            const statColor = palette.statColors[7 - statIdx] || "#00b2e1";
            const statName = t(`stat.${statIdx}` as MessageKey);

            const cards = choices.map((effect, idx) => {
                const { name, desc } = splitTalentLabel(t(`talent.${effect}` as MessageKey, TALENTS[effect]));
                const card = el(
                    "button",
                    "zone-talent-card",
                    { type: "button", "data-field-talent": effect },
                    [
                        el("div", "zone-talent-card-top", {}, [
                            el("kbd", "zone-talent-key", {}, [String(idx + 1)]),
                            el("span", "zone-talent-name ol-thin", {}, [name]),
                        ]),
                        ...(desc ? [el("p", "zone-talent-desc", {}, [desc])] : []),
                    ]
                );
                setStyle(card, "--tc", statColor);
                noFocus(card);
                card.addEventListener("click", () => void this.submit("talent", { effect }));
                return card;
            });

            this.talentsPopup.style.setProperty("--tc", statColor);
            this.talentsPopup.replaceChildren(
                el("div", "zone-talents-head", {}, [
                    el("span", "zone-talents-title ol-thin", {}, [t("zone.talentPickTitle", { stat: statName })]),
                    el("span", "zone-talents-hint ol-thin", {}, [
                        t(isTouch() ? "zone.talentPickHintTouch" : "zone.talentPickHint"),
                    ]),
                ]),
                el("div", "zone-talents-grid", {}, cards)
            );
            this.talentsPopup.hidden = false;
            this.root.parentElement?.classList.add("has-zone-talents");
        } else {
            this.talentsPopup.hidden = true;
            this.root.parentElement?.classList.remove("has-zone-talents");
            if (this.talentsPopup.childElementCount > 0) this.talentsPopup.replaceChildren();
        }
    }

    public update(alive: boolean, now = performance.now()): void {
        const state = this.net.state.zone;
        const zoneId = resolveZoneId(this.net.state.serverGamemode);
        const visible = alive && Boolean(state) && Boolean(zoneId);
        this.root.hidden = this.title.hidden = !visible;

        const hud = this.root.parentElement;
        if (hud) {
            toggleClass(hud, "is-expedition", Boolean(zoneId));
            if (!visible) toggleClass(hud, "has-zone-talents", false);
        }
        if (visible !== this.wasVisible) {
            this.wasVisible = visible;
            // The death screen needs the room, and after the respawn nothing should cover the game
            if (!visible) this.closePanels();
            else if (!account?.bestiary) refreshAccount().catch(() => {});
        }

        // The zone has saved the last kills and pickups by the time the new connection is accepted
        if (this.leaving && this.net.state.accepted) {
            this.leaving = false;
            refreshAccount().catch(() => {});
        }

        this.updateSquad();

        // Boss spawn announcement (chat + prominent banner) triggers on boss arrival,
        // while the Boss health bar shows ONLY near/inside the Boss hall or while Boss is in view.
        const boss = this.net.state.zoneBoss;
        if (!boss || !zoneId) {
            this.announcedBossKey = "";
        }
        if (this.boss !== boss) {
            this.boss = boss;
            if (boss) {
                this.renderBossBar(boss);
            } else {
                this.bossBar.hidden = true;
                this.bossBanner.hidden = true;
            }
        }
        if (visible && boss) {
            const bossKey = `${zoneId}:${boss.kind}:${boss.rarity}`;
            if (this.announcedBossKey !== bossKey) {
                this.announcedBossKey = bossKey;
                const name = formatMobName(boss.kind, boss.rarity);
                this.notice(t("zone.boss", { name }), 0);
                this.showBossBanner(boss, now);
            }
        }

        if (this.bossBannerUntil > 0 && now >= this.bossBannerUntil) {
            this.bossBanner.hidden = true;
            this.bossBannerUntil = 0;
        }

        if (!visible || !state || !zoneId) {
            this.bossBar.hidden = true;
            this.syncBossClasses();
            return;
        }

        this.syncPanels();
        this.syncBag(now);
        tickFieldGear(now);

        const player = this.net.state.getPlayer();
        const px = player?.worldX ?? 0;
        const py = player?.worldY ?? 0;

        // Evaluate Boss health bar proximity / visibility every frame
        const showBossBar = Boolean(boss && this.isBossRelevantToPlayer(boss, px, py));
        setShown(this.bossBar, showBossBar);
        this.syncBossClasses();

        const map = zoneMap(zoneId);
        const depth = (player && map.at(px, py)?.depth) || 0;
        const part = depth < map.checkpoints[1].depth ? 1 : depth < map.checkpoints[2].depth ? 2 : 3;
        setText(this.title, t("zone.section", { zone: t(`mode.${zoneId}` as MessageKey), part }));

        if (state === this.previous) return;
        this.previous = state;
        this.renderStatPanel(state);
    }
}
