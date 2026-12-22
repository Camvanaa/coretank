import {
    CORE_BY_ID,
    LEVELS,
    RARITIES,
    TALENTS,
    TALENT_NODES,
    type Rarity,
    type WeaponId,
} from "../../../shared/src";
import { EXPEDITION, type BossKind } from "../../../shared/src/catalog/expedition";
import type { ZoneState } from "../../../shared/src/expedition";
import { zoneMap } from "../../../shared/src/zoneMap";
import { adoptUnit, errorText, readBestiary, refreshAccount, updateAccount } from "../account";
import { closeBestiaryOverlay, isBestiaryOverlayOpen, openBestiaryOverlay } from "../bestiary";
import { formatBarrelName, formatMobName, t, type MessageKey } from "../i18n";
import { closeInventoryOverlay, isInventoryOverlayOpen } from "../inventory";
import type { DiepNetClient } from "../net/client";
import { ZONE_THEMES, resolveZoneId } from "../render/zoneTheme";
import { el, isTouch, noFocus, setShown, setStyle, setText, toggleClass, withIcon } from "../ui/arena/dom";
import { ICONS } from "../ui/arena/icons";
import { createBarrelCell, rarityTextColor } from "../ui/components/barrelCell";
import { getUiRenderContext } from "../ui/components/renderContext";
import { isSquadOverlayOpen } from "../ui/expedition/squadOverlay";
import { isZonePickerOpen } from "../ui/expedition/zonePicker";
import { closeFieldGear, fieldGear, isFieldGearOpen, tickFieldGear } from "./fieldGear";

const BOSS_HALL_MARGIN = 650; // Show Boss healthbar at Boss hall gate or while Boss is in view
const BOSS_BANNER_DURATION_MS = 4500;
const PICKUP_DURATION_MS = 4500;
const PICKUP_FADE_MS = 350;
const MAX_PICKUPS = 5;
/** On phones only two fit between the sticks and the level bar. */
const MAX_PICKUPS_COMPACT = 2;
/** How long the first click on × waits for the second one. */
const LEAVE_CONFIRM_MS = 3000;

function splitTalentLabel(raw: string): { name: string; desc: string } {
    const colon = raw.search(/[:：]/);
    if (colon < 0) return { name: raw, desc: "" };
    return {
        name: raw.slice(0, colon).trim(),
        desc: raw.slice(colon + 1).trim(),
    };
}

function formatDistance(dist: number): string {
    if (dist >= 1000) return `${(dist / 1000).toFixed(1)}k`;
    return String(Math.round(dist));
}

interface MateCard {
    readonly root: HTMLElement;
    readonly arrow: HTMLElement;
    readonly name: HTMLElement;
    readonly dist: HTMLElement;
    readonly fill: HTMLElement;
}

export class ExpeditionHud {
    private readonly titleAccent = el("span", "zone-title-accent");
    private readonly titleText = el("span", "zone-title-text ol");
    private readonly title = el("div", "zone-title", {}, [this.titleAccent, this.titleText]);
    private readonly leaveBtn = el("button", "", { type: "button" });
    private readonly bagBtn: HTMLButtonElement;
    private readonly gearBtn: HTMLButtonElement;
    private readonly bookBtn: HTMLButtonElement;
    private readonly quickBar: HTMLElement;
    private readonly topLeft: HTMLElement;

    private readonly squadList = el("div", "zone-squad-list", { hidden: true });
    private readonly mateCards: MateCard[] = [];

    private readonly bossBar = el("div", "zone-boss", { hidden: true });
    private readonly bossBanner = el("div", "zone-boss-banner", { hidden: true });

    private readonly talentsPopup = el("div", "zone-talents", { hidden: true });

    private readonly statToggle: HTMLButtonElement;
    private readonly statBody = el("div", "zone-stat-body");
    private readonly statError = el("div", "zone-stat-err ol-thin", { role: "alert", hidden: true });
    private readonly xpProgress = el("progress", "zone-xp-sr", { max: "1", value: "0" });

    private readonly notices = el("div", "zone-notices");
    private readonly pickups = new Map<string, { toast: HTMLElement; label: HTMLElement; count: number; timer: number }>();
    private readonly markers = el("div", "squad-markers");

    public readonly root: HTMLElement;
    /** ArenaHud stacks it with the effects and the skill button in the bottom left corner. */
    public readonly statPanel = el("div", "zone-panel zone-stat-panel", { hidden: true });
    /** Parts an open in-game panel may cut through; ArenaHud hides the ones it touches. */
    public readonly parts: readonly HTMLElement[];

    private boss?: typeof this.net.state.zoneBoss;
    private announcedBossKey = "";
    private bossBannerUntil = 0;
    private squad?: typeof this.net.state.squad;
    private previous?: ZoneState;
    private lastUnspent = -1;
    private manualExpanded: boolean | null = null;
    private busy = false;
    private leaveUntil = 0;
    /** Set between leaving the zone and the answer from the home page connection. */
    private leaving = false;
    private lastZoneId: string | null = null;
    private lastHudExpanded = false;

    constructor(
        private readonly net: DiepNetClient,
        private readonly blocked: () => boolean,
        map: HTMLElement
    ) {
        map.append(this.markers);

        this.bagBtn = withIcon(
            el("button", "ab ab-blue zone-hud-btn zone-bag-open", { type: "button", title: `${t("inventory.title")} (I)` }, [
                el("span", "zone-hud-btn-lbl", {}, [t("zone.hudInventory")]),
                el("kbd", "zone-hud-kbd", {}, ["I"]),
            ]),
            ICONS.bag
        );
        noFocus(this.bagBtn);
        this.bagBtn.addEventListener("click", () => fieldGear(net, true));

        this.gearBtn = withIcon(
            el("button", "ab ab-blue zone-hud-btn zone-gear-open", { type: "button", title: `${t("gear.title")} (L)` }, [
                el("span", "zone-hud-btn-lbl", {}, [t("zone.hudLoadouts")]),
                el("kbd", "zone-hud-kbd", {}, ["L"]),
            ]),
            ICONS.wrench
        );
        noFocus(this.gearBtn);
        this.gearBtn.addEventListener("click", () => fieldGear(net, false));

        this.bookBtn = withIcon(
            el("button", "ab ab-purple zone-hud-btn bestiary-open", { type: "button", title: t("book.title") }, [
                el("span", "zone-hud-btn-lbl", {}, [t("zone.hudBook")]),
            ]),
            ICONS.book
        );
        noFocus(this.bookBtn);
        this.bookBtn.addEventListener("click", () => {
            const zId = resolveZoneId(this.net.state.serverGamemode);
            openBestiaryOverlay(readBestiary, zId ?? "all", true);
        });

        this.quickBar = el("div", "zone-quick-bar", {}, [this.bagBtn, this.gearBtn, this.bookBtn]);
        noFocus(this.leaveBtn);
        this.leaveBtn.addEventListener("click", () => {
            if (this.leaveUntil) this.leave();
            else this.askToLeave(performance.now() + LEAVE_CONFIRM_MS);
        });
        this.askToLeave(0);
        this.topLeft = el("div", "zone-top-left", {}, [
            el("div", "zone-title-row", {}, [this.title, this.leaveBtn]),
            this.quickBar,
        ]);

        this.statToggle = withIcon(
            el("button", "ab ab-blue zone-stat-toggle", { type: "button" }, [
                el("span", "zone-stat-toggle-lbl", {}, [t("zone.statsToggle")]),
            ]),
            ICONS.stats
        );
        noFocus(this.statToggle);
        this.statToggle.addEventListener("click", () => {
            const currentlyOpen = this.isStatsExpanded(this.previous?.unit.unspent ?? 0);
            this.manualExpanded = !currentlyOpen;
            this.syncStatPanelCollapse();
        });

        this.statPanel.append(this.xpProgress, this.statToggle, this.statBody, this.statError);

        this.root = el("div", "zone-hud", { hidden: true }, [
            this.topLeft,
            this.squadList,
            this.bossBar,
            this.bossBanner,
            this.talentsPopup,
            this.notices,
        ]);

        this.parts = [
            this.title,
            this.leaveBtn,
            this.quickBar,
            this.squadList,
            this.bossBar,
            this.bossBanner,
            this.talentsPopup,
            this.statPanel,
            this.notices,
        ];

        window.addEventListener("keydown", (e) => {
            if (
                this.root.hidden ||
                this.blocked() ||
                e.repeat ||
                e.ctrlKey ||
                e.altKey ||
                e.metaKey ||
                isZonePickerOpen() ||
                isSquadOverlayOpen() ||
                isBestiaryOverlayOpen()
            ) {
                return;
            }
            if (e.code === "KeyI") {
                e.preventDefault();
                fieldGear(net, true);
                return;
            }
            if (isInventoryOverlayOpen()) return;
            if (e.code === "KeyL") {
                e.preventDefault();
                fieldGear(net, false);
                return;
            }
            if (isFieldGearOpen()) return;
            // Talent two-card choice takes priority for keys 1 / 2 when visible
            if (!this.talentsPopup.hidden && (e.key === "1" || e.key === "2")) {
                const idx = Number(e.key) - 1;
                const btn = this.talentsPopup.querySelectorAll<HTMLButtonElement>("button")[idx];
                if (btn) {
                    e.preventDefault();
                    btn.click();
                    return;
                }
            }
            if (/^[1-8]$/.test(e.key)) {
                const btn = this.statBody.querySelector<HTMLButtonElement>(`[data-field-stat="${+e.key - 1}"]`);
                if (btn && !btn.disabled) {
                    e.preventDefault();
                    btn.click();
                }
            }
        });
    }

    public applyLocale(): void {
        this.bagBtn.title = `${t("inventory.title")} (I)`;
        this.gearBtn.title = `${t("gear.title")} (L)`;
        this.bookBtn.title = t("book.title");
        const bagLbl = this.bagBtn.querySelector(".zone-hud-btn-lbl");
        if (bagLbl) bagLbl.textContent = t("zone.hudInventory");
        const gearLbl = this.gearBtn.querySelector(".zone-hud-btn-lbl");
        if (gearLbl) gearLbl.textContent = t("zone.hudLoadouts");
        const bookLbl = this.bookBtn.querySelector(".zone-hud-btn-lbl");
        if (bookLbl) bookLbl.textContent = t("zone.hudBook");
        this.askToLeave(this.leaveUntil);
        this.previous = undefined;
        this.boss = undefined;
        this.squad = undefined;
    }

    /** × beside the zone name; until the given time it asks "Leave?" and the next click goes through. */
    private askToLeave(until: number): void {
        this.leaveUntil = until;
        this.leaveBtn.className = `ab ${until ? "ab-red is-asking" : "ab-gray"} zone-leave`;
        this.leaveBtn.textContent = until ? t("zone.leaveConfirm") : "×";
        this.leaveBtn.title = t("zone.leave");
        this.leaveBtn.setAttribute("aria-label", t(until ? "zone.leaveConfirm" : "zone.leave"));
    }

    /** Connecting again takes the tank out of the zone and shows the home page with the same zone selected. */
    private leave(): void {
        const unit = this.net.state.zone?.unit;
        closeInventoryOverlay();
        closeBestiaryOverlay();
        if (unit) adoptUnit(unit);
        this.leaving = true;
        this.net.connect(this.net.currentGamemode);
    }

    private isStatsExpanded(unspent: number): boolean {
        if (this.manualExpanded !== null) return this.manualExpanded;
        return unspent > 0;
    }

    private syncStatPanelCollapse(): void {
        const unspent = this.previous?.unit.unspent ?? 0;
        const expanded = this.isStatsExpanded(unspent);
        this.statPanel.classList.toggle("is-collapsed", !expanded);
        this.statBody.hidden = !expanded;
        this.statToggle.hidden = expanded && unspent > 0;
        this.statToggle.className = `ab ${unspent > 0 ? "ab-green" : "ab-blue"} zone-stat-toggle`;
        const lbl = this.statToggle.querySelector(".zone-stat-toggle-lbl");
        const nextText =
            unspent > 0
                ? `${t("zone.statsToggle")} ${t("zone.unspentBadge", { count: unspent })}`
                : t("zone.statsToggle");
        if (lbl) lbl.textContent = nextText;
        else this.statToggle.textContent = nextText;
        const hud = this.root.parentElement;
        if (hud && expanded !== this.lastHudExpanded) {
            this.lastHudExpanded = expanded;
            toggleClass(hud, "has-zone-stats", expanded);
        }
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
        const name = formatMobName(boss.kind, boss.rarity);
        const rColor = rarityTextColor(boss.rarity as Rarity);
        const hpRatio = boss.max > 0 ? Math.max(0, Math.min(1, boss.hp / boss.max)) : 0;
        const thresholds =
            boss.rarity === 7
                ? EXPEDITION.citadel.superThresholds
                : EXPEDITION.bosses[boss.kind as BossKind]?.thresholds ?? [];

        const titleEl = el("span", "zone-boss-name ol-thin", {}, [name]);
        titleEl.style.color = rColor;

        const phaseBadge = el("span", "zone-boss-phase ol-thin", {}, [t("zone.phase", { phase: boss.phase })]);
        const head = el("div", "zone-boss-head", {}, [
            withIcon(el("span", "zone-boss-icon"), ICONS.boss),
            titleEl,
            phaseBadge,
        ]);

        const fill = el("i", "zone-boss-fill");
        fill.style.transform = `scaleX(${hpRatio.toFixed(4)})`;
        fill.style.background = RARITIES[boss.rarity]?.color ?? "#f14e54";

        const ticks = thresholds.map((pct) => {
            const tick = el("span", "zone-boss-tick");
            tick.style.left = `${pct}%`;
            return tick;
        });

        const pctText = el("span", "zone-boss-pct ol-thin", {}, [`${Math.ceil(hpRatio * 100)}%`]);
        const track = el(
            "div",
            "zone-boss-track",
            {
                role: "progressbar",
                "aria-valuemin": "0",
                "aria-valuemax": String(Math.round(boss.max)),
                "aria-valuenow": String(Math.round(boss.hp)),
            },
            [fill, ...ticks, pctText]
        );

        this.bossBar.style.setProperty("--bc", RARITIES[boss.rarity]?.color ?? "#f14e54");
        this.bossBar.replaceChildren(head, track);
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

    private updateSquad(alive: boolean): void {
        const squad = this.net.state.squad;
        const player = this.net.state.getPlayer();

        if (squad !== this.squad) {
            this.squad = squad;
            this.markers.replaceChildren();
            if (squad) {
                for (const event of squad.events.splice(0)) {
                    this.notice(
                        t(`squad.${event.type}`, {
                            name: event.name || t("hud.unnamed"),
                            level: event.level ?? 0,
                        }),
                        2
                    );
                }
                for (const mate of squad.markers) {
                    const marker = el("div", "squad-marker ol-thin", {}, [
                        el("span", "squad-marker-name", {}, [mate.name || t("hud.unnamed")]),
                    ]);
                    const pctX = Math.max(8, Math.min(92, 50 + mate.x / 400));
                    const pctY = Math.max(14, Math.min(86, 50 + mate.y / 120));
                    marker.style.left = `${pctX}%`;
                    marker.style.top = `${pctY}%`;
                    if (pctX > 55) marker.style.transform = "translate(-100%, -50%)";
                    else marker.style.transform = "translate(0, -50%)";
                    this.markers.append(marker);
                }
            }
        }

        // Left-side squad teammate list with live HP bar & directional arrow (hidden when empty)
        const mates = alive && squad ? squad.markers : [];
        setShown(this.squadList, mates.length > 0);
        while (this.mateCards.length < mates.length) this.mateCards.push(this.createMateCard());
        const px = player?.worldX ?? 0;
        const py = player?.worldY ?? 0;
        for (const [i, card] of this.mateCards.entries()) {
            const mate = mates[i];
            setShown(card.root, Boolean(mate));
            if (!mate) continue;
            const dx = mate.x - px;
            const dy = mate.y - py;
            const deg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
            const hp = Math.max(0, Math.min(1, mate.health));
            setStyle(card.arrow, "transform", `rotate(${deg.toFixed(1)}deg)`);
            setText(card.name, mate.name || t("hud.unnamed"));
            setText(card.dist, formatDistance(Math.hypot(dx, dy)));
            setStyle(card.fill, "transform", `scaleX(${hp.toFixed(3)})`);
            setStyle(card.fill, "--hp", hp > 0.5 ? "#00e16e" : hp > 0.25 ? "#ffe869" : "#f14e54");
        }
    }

    private createMateCard(): MateCard {
        const arrow = withIcon(el("span", "zone-mate-arrow"), ICONS.compass);
        const name = el("span", "zone-mate-name ol-thin");
        const dist = el("span", "zone-mate-dist ol-thin");
        const fill = el("i", "zone-mate-hp-fill");
        const root = el("div", "zone-mate-card", {}, [
            arrow,
            el("div", "zone-mate-info", {}, [
                el("div", "zone-mate-head", {}, [name, dist]),
                el("div", "zone-mate-hp-track", {}, [fill]),
            ]),
        ]);
        this.squadList.append(root);
        return { root, arrow, name, dist, fill };
    }

    private renderStatPanel(state: ZoneState): void {
        const { unit, choices } = state;
        const { palette } = getUiRenderContext();
        const maxXp = LEVELS[unit.level - 1]?.xp ?? 0;
        this.xpProgress.max = maxXp || 1;
        this.xpProgress.value = maxXp ? unit.xp : 1;

        if (this.lastUnspent !== unit.unspent) {
            if (unit.unspent > 0 && this.lastUnspent <= 0) {
                this.manualExpanded = null; // Auto-expand when gaining unspent points
            } else if (unit.unspent === 0) {
                this.manualExpanded = null; // Auto-collapse when all points are spent
            }
            this.lastUnspent = unit.unspent;
        }

        const submit = async (action: string, data: object) => {
            if (this.busy) return;
            this.busy = true;
            this.statError.hidden = true;
            try {
                await updateAccount(action, { unit: unit.id, ...data });
                this.net.refreshGear();
            } catch (e) {
                this.statError.textContent = errorText(e);
                this.statError.hidden = false;
            } finally {
                this.busy = false;
            }
        };

        const collapseBtn = el(
            "button",
            "ab ab-gray hg-btn-xs zone-stat-min",
            { type: "button", "aria-label": t("sandbox.collapse") },
            ["−"]
        );
        noFocus(collapseBtn);
        collapseBtn.addEventListener("click", () => {
            this.manualExpanded = false;
            this.syncStatPanelCollapse();
        });

        const header = el("div", "zone-stat-head", {}, [
            el("span", "zone-stat-title ol-thin", {}, [t("zone.statsTitle")]),
            ...(unit.unspent > 0
                ? [el("span", "zone-unspent-pill ol-thin", {}, [t("zone.unspentBadge", { count: unit.unspent })])]
                : []),
            collapseBtn,
        ]);

        const list = el("div", "zone-stats");
        unit.stats.forEach((n, i) => {
            const cap = CORE_BY_ID[unit.core].statCaps[i];
            const name = t(`stat.${i}` as MessageKey);
            const color = palette.statColors[7 - i] || "#85ff43";
            const canAdd = unit.unspent > 0 && n < cap;

            const divs: HTMLElement[] = [];
            for (let s = 0; s < cap; s++) {
                divs.push(el("i", ""));
            }

            const fill = el("span", "zone-stat-fill");
            fill.style.transform = `scaleX(${(cap > 0 ? n / cap : 0).toFixed(4)})`;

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
                        fill,
                        el("span", "zone-stat-dividers", {}, divs),
                        el("span", "zone-stat-lbl ol", {}, [name]),
                    ]),
                    el("span", "zone-stat-cnt ol-thin", {}, [`${n}/${cap}`]),
                    el("span", "zone-stat-plus ol-thin", {}, ["+"]),
                ]
            );
            setStyle(btn, "--c", color);
            noFocus(btn);
            btn.addEventListener("click", () => void submit("allocate", { stat: i, count: 1 }));
            list.append(btn);
        });

        this.statBody.replaceChildren(header, list);
        this.syncStatPanelCollapse();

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
                card.addEventListener("click", () => void submit("talent", { effect }));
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

    /** More of the same barrel raises the count on its toast; past the limit the longest untouched toast goes. */
    private showPickup(kind: WeaponId, rarity: Rarity): void {
        const key = `${kind}:${rarity}`;
        let pickup = this.pickups.get(key);
        if (pickup) {
            window.clearTimeout(pickup.timer);
            this.pickups.delete(key);
            pickup.count++;
            pickup.toast.classList.remove("is-fading");
        } else {
            const label = el("span", "zone-pickup-name ol-thin");
            label.style.color = rarityTextColor(rarity);
            const cell = createBarrelCell({ kind, rarity, size: "sm", interactive: false, extraClass: "zone-pickup-cell" });
            const toast = el("div", "zone-pickup", {}, [cell, label]);
            toast.style.setProperty("--rc", (RARITIES[rarity] ?? RARITIES[0]).color);
            this.notices.append(toast);
            pickup = { toast, label, count: 1, timer: 0 };
        }
        // Re-inserting keeps the map ordered by last use
        this.pickups.set(key, pickup);
        const name = formatBarrelName(kind, rarity);
        setText(pickup.label, pickup.count > 1 ? `+ ${name} ×${pickup.count}` : `+ ${name}`);

        const remove = (id: string): void => {
            const gone = this.pickups.get(id)!;
            window.clearTimeout(gone.timer);
            gone.toast.remove();
            this.pickups.delete(id);
        };
        const { toast } = pickup;
        pickup.timer = window.setTimeout(() => {
            toast.classList.add("is-fading");
            this.pickups.get(key)!.timer = window.setTimeout(() => remove(key), PICKUP_FADE_MS);
        }, PICKUP_DURATION_MS - PICKUP_FADE_MS);

        const limit = this.root.parentElement?.hasAttribute("data-compact") ? MAX_PICKUPS_COMPACT : MAX_PICKUPS;
        while (this.pickups.size > limit) remove(this.pickups.keys().next().value!);
    }

    public update(alive: boolean, now = performance.now()): void {
        const state = this.net.state.zone;
        const zoneId = resolveZoneId(this.net.state.serverGamemode);
        const visible = alive && Boolean(state) && Boolean(zoneId);
        this.root.hidden = this.statPanel.hidden = !visible;

        const hud = this.root.parentElement;
        if (hud) {
            toggleClass(hud, "is-expedition", Boolean(zoneId));
            if (!visible) {
                if (this.leaveUntil) this.askToLeave(0);
                toggleClass(hud, "has-zone-stats", false);
                toggleClass(hud, "has-zone-talents", false);
                this.lastHudExpanded = false;
                closeFieldGear();
            }
        }

        // The zone has saved the last kills and pickups by the time the new connection is accepted
        if (this.leaving && this.net.state.accepted) {
            this.leaving = false;
            refreshAccount().catch(() => {});
        }

        this.updateSquad(visible);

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

        tickFieldGear(now);
        if (this.leaveUntil && now >= this.leaveUntil) this.askToLeave(0);

        const player = this.net.state.getPlayer();
        const px = player?.worldX ?? 0;
        const py = player?.worldY ?? 0;

        // Evaluate Boss health bar proximity / visibility every frame
        const showBossBar = Boolean(boss && this.isBossRelevantToPlayer(boss, px, py));
        setShown(this.bossBar, showBossBar);
        this.syncBossClasses();

        // Florr-style bottom-right pickup toast stack with real #83 barrel item cells
        for (const drop of this.net.state.pickups.splice(0)) this.showPickup(drop.kind, drop.rarity as Rarity);

        // Update zone title & section pill (1/3, 2/3, 3/3)
        if (this.lastZoneId !== zoneId) {
            this.lastZoneId = zoneId;
            const theme = ZONE_THEMES[zoneId];
            this.titleAccent.style.background = theme.accent;
            this.title.style.setProperty("--zc", theme.accent);
        }
        const map = zoneMap(zoneId);
        const depth = (player && map.at(px, py)?.depth) || 0;
        const part = depth < map.checkpoints[1].depth ? 1 : depth < map.checkpoints[2].depth ? 2 : 3;
        const nextTitle = t("zone.section", { zone: t(`mode.${zoneId}` as MessageKey), part });
        if (nextTitle !== this.titleText.textContent) this.titleText.textContent = nextTitle;

        if (state === this.previous) return;
        this.previous = state;
        this.renderStatPanel(state);
    }
}
