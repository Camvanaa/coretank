import {
    ALLOY_SUB_SCALE,
    ECONOMY,
    RARITIES,
    SUPER_CONVERT_RARITY,
    WEAPON_BY_ID,
    canCraftAll,
    craftRate,
    formatAccountAlloy,
    formatAlloyAmount,
    settleAbsorbAlloy,
    type Rarity,
    type WeaponId,
} from "../../../../shared/src";
import type { Account, CraftSummary, CraftTotal } from "../../../../shared/src/account";
import { account as currentAccount } from "../../account";
import { formatBarrelName, formatPercent, getCatalogLocale, localizeText, t } from "../../i18n";
import { el, isTouch, noFocus, paint, setShown, setStyle, setText, toggleClass } from "../arena/dom";
import { ICONS, SILHOUETTES } from "../arena/icons";
import { flyAlloyBadge } from "../components/alloyFly";
import { createBarrelCell, createCountTag, rarityTextColor } from "../components/barrelCell";
import { confirmDialog } from "../components/confirmDialog";
import { button, icon } from "../home/parts";
import { AbsorbPot, type Stake } from "./absorbPot";
import { barrelTip, neededBarrels, tipStat, tipStats } from "./barrelTip";
import { CraftRing, rollTime } from "./craftRing";
import { Panel, type PanelHost } from "./frame";
import { BarrelWall } from "./wall";

export type ForgeTab = "craft" | "absorb" | "convert";

const { cost } = ECONOMY.craft;
/** From Mythic on, absorbing asks first. */
const PRECIOUS = 5;
const RED = "#bb5555";
const EMERALD = "#18a86b";
const GREY = "#aaaaaa";
const BLUE = "#00b2e1";

function formatCompactAccountAlloy(alloy: number, sub: number): string {
    const whole = Math.max(0, Math.floor(alloy));
    if (!sub || sub <= 0) return whole.toLocaleString("en-US");
    const frac = sub / ALLOY_SUB_SCALE;
    if (frac < 0.01) return whole.toLocaleString("en-US");
    const total = whole + frac;
    return total.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function resultText({ successes, lost }: CraftSummary): string {
    return t("inventory.result", { successes, lost });
}

function loadoutNames(list: readonly string[]): string {
    const zh = getCatalogLocale() === "zh";
    const names = list.slice(0, 3).map(name => zh ? `「${name}」` : `“${name}”`).join(zh ? "" : ", ");
    return list.length > 3 ? t("forge.moreLoadouts", { names, count: list.length }) : names;
}

function buildCraftResultView(summary: CraftSummary, onBack: () => void): HTMLElement {
    const back = button("ab ab-gray pn-subview-back", onBack, [t("inventory.close")]);
    const done = button("ab ab-blue pn-subview-done", onBack, [t("menu.close")]);
    const cells = summary.gained?.map(({ kind, rarity, count }) => {
        const cell = createBarrelCell({ kind, rarity, count, named: true });
        if (count === 1) cell.append(createCountTag(count));
        return el("div", "pn-crafted", {}, [cell, el("span", "ol-thin", {
            style: `color:${rarityTextColor(rarity)}`,
        }, [localizeText(RARITIES[rarity].name)])]);
    });
    const notes: HTMLElement[] = [];
    if (summary.refilled?.length) notes.push(el("p", "pn-subview-note ol-thin", {}, [t("forge.refilled", { names: loadoutNames(summary.refilled) })]));
    if (summary.unfit?.length) notes.push(el("p", "pn-subview-note ol-thin", {}, [t("forge.unfit", { names: loadoutNames(summary.unfit) })]));
    return el("div", "pn-subview pn-craft-result", { role: "region", "aria-label": t("forge.result") }, [
        el("div", "pn-subview-bar", {}, [
            back,
            el("h3", "pn-subview-title ol-thin", {}, [t("forge.result")]),
        ]),
        el("div", "pn-scroll pn-subview-scroll", {}, [
            el("p", "pn-stats-total ol-thin", {}, [resultText(summary)]),
            cells?.length ? el("div", "pn-gained", {}, cells) : el("p", "pn-stats-empty ol-thin", {}, [t("forge.noGain")]),
            ...notes,
        ]),
        el("div", "pn-subview-foot", {}, [done]),
    ]);
}

function buildCraftStatsView(totals: readonly CraftTotal[], onBack: () => void): HTMLElement {
    const back = button("ab ab-gray pn-subview-back", onBack, [t("inventory.close")]);
    const done = button("ab ab-blue pn-subview-done", onBack, [t("menu.close")]);
    const valid = totals.filter((e) => (e.successes > 0 || e.lost > 0) && WEAPON_BY_ID[e.kind] && RARITIES[e.rarity]);
    const totalSuccesses = valid.reduce((s, e) => s + e.successes, 0);
    const totalLost = valid.reduce((s, e) => s + e.lost, 0);

    const scrollNodes: HTMLElement[] = [
        el("p", "pn-stats-total ol-thin", {}, [t("forge.statsTotal", { successes: totalSuccesses, lost: totalLost })]),
    ];

    if (!valid.length) {
        scrollNodes.push(el("p", "pn-stats-empty ol-thin", {}, [t("forge.statsEmpty")]));
    } else {
        const byTier = new Map<Rarity, { successes: number; lost: number }>();
        for (const item of valid) {
            const cur = byTier.get(item.rarity) ?? { successes: 0, lost: 0 };
            cur.successes += item.successes;
            cur.lost += item.lost;
            byTier.set(item.rarity, cur);
        }
        const tierOrders = [...byTier.keys()].sort((a, b) => b - a);
        const tierTable = el("table", "pn-stats-table ol-thin", {}, [
            el("thead", "", {}, [
                el("tr", "", {}, [
                    el("th", "", {}, [t("forge.statsColTier")]),
                    el("th", "is-num", {}, [t("forge.statsColSuccess")]),
                    el("th", "is-num", {}, [t("forge.statsColLost")]),
                    el("th", "is-num", {}, [t("forge.statsColBaseRate")]),
                ]),
            ]),
            el("tbody", "", {}, tierOrders.map((r) => {
                const agg = byTier.get(r)!;
                const nextR = Math.min(RARITIES.length - 1, r + 1) as Rarity;
                const basePct = craftRate(r, 0);
                return el("tr", "", {}, [
                    el("td", "", {}, [
                        el("span", "", { style: `color:${rarityTextColor(r)}` }, [localizeText(RARITIES[r].name)]),
                        " → ",
                        el("span", "", { style: `color:${rarityTextColor(nextR)}` }, [localizeText(RARITIES[nextR].name)]),
                    ]),
                    el("td", "is-num is-ok", {}, [`+${agg.successes}`]),
                    el("td", "is-num is-bad", {}, [`-${agg.lost}`]),
                    el("td", "is-num", {}, [formatPercent(basePct)]),
                ]);
            })),
        ]);

        const sortedItems = [...valid].sort(
            (a, b) => b.rarity - a.rarity || b.successes - a.successes || b.lost - a.lost || a.kind.localeCompare(b.kind)
        );
        const barrelTable = el("table", "pn-stats-table ol-thin", {}, [
            el("thead", "", {}, [
                el("tr", "", {}, [
                    el("th", "", {}, [t("forge.statsColBarrel")]),
                    el("th", "", {}, [t("forge.statsColTier")]),
                    el("th", "is-num", {}, [t("forge.statsColSuccess")]),
                    el("th", "is-num", {}, [t("forge.statsColLost")]),
                ]),
            ]),
            el("tbody", "", {}, sortedItems.map((item) => {
                const nextR = Math.min(RARITIES.length - 1, item.rarity + 1) as Rarity;
                return el("tr", "", {}, [
                    el("td", "", {}, [localizeText(WEAPON_BY_ID[item.kind].name)]),
                    el("td", "", {}, [
                        el("span", "", { style: `color:${rarityTextColor(item.rarity)}` }, [localizeText(RARITIES[item.rarity].name)]),
                        " → ",
                        el("span", "", { style: `color:${rarityTextColor(nextR)}` }, [localizeText(RARITIES[nextR].name)]),
                    ]),
                    el("td", "is-num is-ok", {}, [`+${item.successes}`]),
                    el("td", "is-num is-bad", {}, [`-${item.lost}`]),
                ]);
            })),
        ]);

        scrollNodes.push(
            el("div", "pn-stats-sub ol-thin", {}, [t("forge.statsTierHead")]),
            tierTable,
            el("div", "pn-stats-sub ol-thin", {}, [t("forge.statsBarrelHead")]),
            barrelTable
        );
    }

    return el("div", "pn-subview pn-craft-result pn-craft-stats", { role: "region", "aria-label": t("forge.statsTitle") }, [
        el("div", "pn-subview-bar", {}, [
            back,
            el("h3", "pn-subview-title ol-thin", {}, [t("forge.statsTitle")]),
        ]),
        el("div", "pn-scroll pn-subview-scroll", {}, scrollNodes),
        el("div", "pn-subview-foot", {}, [done]),
    ]);
}

/** Crafting, absorbing into Alloy (`Legendary = 1`), and Super conversion into Essence (`G`). */
export class ForgePanel extends Panel {
    private tab: ForgeTab;
    private account!: Account;
    /** By kind and rarity. */
    private owned = new Map<string, number>();
    private wallInitialized = false;

    private readonly craftTab: HTMLButtonElement;
    private readonly absorbTab: HTMLButtonElement;
    private readonly convertTab: HTMLButtonElement;
    private readonly tabs: HTMLElement;

    private readonly ring = new CraftRing(() => this.takeBack());
    private readonly craft = button("ab pn-go craft-go", () => this.pressCraft(), [t("inventory.craft")]);
    private readonly craftAll = button("ab ab-gray craft-all", () => this.pressCraftAll(), [t("forge.craftAll")]);
    private readonly craftStats = button("ab ab-gray craft-stats", () => this.openCraftStats(), [t("forge.stats")]);
    private hasCraftable = false;
    private readonly rate = el("div", "pn-rate ol-thin");
    private load: Stake | null = null;
    /** The ring still shows what the last craft left. */
    private result: CraftSummary | null = null;

    private readonly pot = new AbsorbPot((kind, rarity) => this.stake(kind, rarity, 0));

    private readonly gain = el("span");
    private readonly absorb = button("ab pn-go absorb-go", () => this.pressAbsorb(), [el("span", "", {}, [t("inventory.absorb")]), this.gain]);
    private readonly balance = el("span");
    private readonly balancePill = el("div", "pn-balance ol-thin", {}, [icon(SILHOUETTES.alloy, "pn-alloy"), this.balance]);
    private readonly absorbRule = el("div", "pn-subnote ol-thin", {}, [t("forge.absorbBase")]);
    private readonly stakes = new Map<string, Stake>();

    private readonly convertGain = el("span");
    private readonly convert = button("ab pn-go convert-go", () => this.pressConvert(), [
        el("span", "", {}, [t("inventory.convert")]),
        this.convertGain,
    ]);
    private readonly convertBalance = el("span");
    private readonly convertBalancePill = el("div", "pn-balance is-essence ol-thin", {}, [
        icon(SILHOUETTES.essence, "pn-alloy"),
        this.convertBalance,
    ]);
    private readonly convertRule = el("div", "pn-subnote ol-thin", {}, [
        t("forge.convertBase", { rate: formatAlloyAmount(ECONOMY.superConvert) }),
    ]);
    private readonly convertStakes = new Map<string, Stake>();

    private readonly line = el("p", "pn-line ol-thin", { role: "status" });
    private readonly stage = el("div", "pn-stage", {}, [
        el("div", "pn-round", {}, [this.ring.root, this.pot.root]),
        el("div", "pn-side is-craft", {}, [this.craft, this.rate, this.craftAll, this.craftStats]),
        el("div", "pn-side is-absorb", {}, [this.absorb, this.balancePill, this.absorbRule]),
        el("div", "pn-side is-convert", {}, [this.convert, this.convertBalancePill, this.convertRule]),
    ]);
    private readonly wall = new BarrelWall({
        press: (kind, rarity, all) => {
            if (this.tab === "craft") this.fill(kind, rarity, all);
            else if (this.tab === "absorb") this.stake(kind, rarity, all ? Infinity : this.staked(kind, rarity) + 1);
            else if (rarity === SUPER_CONVERT_RARITY) this.stake(kind, rarity, all ? Infinity : this.staked(kind, rarity) + 1);
        },
        hold: (kind, rarity) => {
            if (this.tab === "craft") {
                this.fill(kind, rarity, true);
                return false;
            }
            if (this.tab === "convert" && rarity !== SUPER_CONVERT_RARITY) return false;
            this.stake(kind, rarity, this.staked(kind, rarity) + 1);
            return true;
        },
        column: (rarity) => this.stakeColumn(rarity),
    });
    private readonly subviewHost = el("div", "pn-subview-host", { hidden: true });
    private savedWallScroll = 0;
    private savedBodyScroll = 0;
    private savedWallLeft = 0;
    private savedBodyLeft = 0;

    public constructor(host: PanelHost, initialTab: ForgeTab = "craft") {
        super("craft", host, "inventory.craft");
        this.tab = initialTab;
        this.craftTab = this.makeTab("craft", t("inventory.craft"));
        this.absorbTab = this.makeTab("absorb", t("inventory.absorb"));
        this.convertTab = this.makeTab("convert", t("inventory.convert"));
        this.tabs = el("div", "pn-tabs has-3 pn-forge-tabs", { role: "tablist" }, [
            this.craftTab,
            this.absorbTab,
            this.convertTab,
        ]);
        this.body.append(this.tabs, this.stage, this.line, this.wall.root, this.subviewHost);
        this.describe(this.wall.root, (target) => target.closest(".pn-plate"), (plate) => {
            const kind = plate.dataset.kind as WeaponId, rarity = Number(plate.dataset.at) as Rarity;
            const nodes = barrelTip(kind, rarity);
            if (!this.count(kind, rarity)) {
                nodes.splice(2, nodes.length, el("div", "pn-tip-none ol-thin", {}, [t("forge.none")]));
            } else {
                const stats = tipStats(nodes);
                stats.append(
                    tipStat(
                        t("forge.tipAbsorb"),
                        t("forge.tipAlloyVal", { amount: formatAlloyAmount(ECONOMY.absorb[rarity]) }),
                        "#ffe869"
                    )
                );
                if (rarity === SUPER_CONVERT_RARITY) {
                    stats.append(
                        tipStat(
                            t("forge.tipConvert"),
                            t("forge.tipEssenceVal", { amount: formatAlloyAmount(ECONOMY.superConvert) }),
                            "#2bffa3"
                        )
                    );
                }
            }
            return nodes;
        });
        // Whoever clicks through the wall wants to see it
        this.wall.root.addEventListener("pointerdown", () => this.tip.hide());
        this.showSide();
    }

    public get activeTab(): ForgeTab {
        return this.tab;
    }

    private makeTab(id: ForgeTab, label: string): HTMLButtonElement {
        const node = el("button", "pn-tab ol-thin", {
            type: "button",
            role: "tab",
            "data-forge-tab": id,
        }, [label]);
        noFocus(node);
        node.addEventListener("click", () => this.setTab(id));
        return node;
    }

    public setTab(next: ForgeTab): void {
        if (this.tab === next || this.ring.isRolling || this.busy) return;
        this.tab = next;
        this.tip.hide();
        this.showSide();
        this.draw("all");
    }

    private activeStakes(): Map<string, Stake> {
        return this.tab === "convert" ? this.convertStakes : this.stakes;
    }

    private count(kind: WeaponId, rarity: number): number {
        return this.owned.get(`${kind}:${rarity}`) ?? 0;
    }

    private staked(kind: WeaponId, rarity: Rarity): number {
        return this.activeStakes().get(`${kind}:${rarity}`)?.count ?? 0;
    }

    protected update(account: Account): void {
        // What the server has decided shows when the ring has stopped
        if (this.ring.isRolling) return;
        this.markAccountSeen(account);
        const prevOwned = this.owned;
        const nextOwned = new Map(account.barrels.map((b) => [`${b.kind}:${b.rarity}`, b.count]));
        const dirty = this.wallInitialized ? new Set<string>() : null;
        if (dirty) {
            for (const [k, v] of nextOwned) if (prevOwned.get(k) !== v) dirty.add(k);
            for (const k of prevOwned.keys()) if (!nextOwned.has(k)) dirty.add(k);
        }
        this.account = account;
        this.owned = nextOwned;
        if (!dirty || dirty.size) this.hasCraftable = canCraftAll(account.barrels);
        // Nothing lies here that the account no longer has
        const { load } = this;
        if (load && this.count(load.kind, load.rarity) < load.count) {
            const count = this.count(load.kind, load.rarity);
            dirty?.add(`${load.kind}:${load.rarity}`);
            this.setLoad(count ? { ...load, count } : null);
        }
        for (const map of [this.stakes, this.convertStakes]) {
            for (const { kind, rarity, count } of [...map.values()]) {
                const have = this.count(kind, rarity);
                if (have < count) {
                    dirty?.add(`${kind}:${rarity}`);
                    if (have > 0) map.set(`${kind}:${rarity}`, { kind, rarity, count: have });
                    else map.delete(`${kind}:${rarity}`);
                }
            }
        }
        if (this.tab !== "craft") this.pot.show([...this.activeStakes().values()]);
        if (dirty) this.draw(dirty);
        else {
            this.wallInitialized = true;
            this.draw("all");
        }
    }

    public override escape(): boolean {
        if (!this.subviewHost.hidden) {
            this.closeSubview();
            return true;
        }
        return super.escape();
    }

    private openSubview(view: HTMLElement): void {
        this.tip.hide();
        // On short screens the body scrolls together with the ring.
        this.savedBodyScroll = this.body.scrollTop;
        this.savedWallScroll = this.wall.root.scrollTop;
        this.savedBodyLeft = this.body.scrollLeft;
        this.savedWallLeft = this.wall.root.scrollLeft;
        setShown(this.tabs, false);
        setShown(this.stage, false);
        setShown(this.line, false);
        setShown(this.wall.root, false);
        this.subviewHost.replaceChildren(view);
        setShown(this.subviewHost, true);
        view.querySelector<HTMLButtonElement>(".pn-subview-back")?.focus({ preventScroll: true });
    }

    private closeSubview(): void {
        if (this.subviewHost.hidden) return;
        this.subviewHost.replaceChildren();
        setShown(this.subviewHost, false);
        setShown(this.tabs, true);
        setShown(this.stage, true);
        setShown(this.line, true);
        setShown(this.wall.root, true);
        this.body.scrollTop = this.savedBodyScroll;
        this.wall.root.scrollTop = this.savedWallScroll;
        this.body.scrollLeft = this.savedBodyLeft;
        this.wall.root.scrollLeft = this.savedWallLeft;
    }

    public override closed(): void {
        super.closed();
        this.ring.stop();
        this.wall.destroy();
    }

    private showSide(): void {
        const { tab } = this;
        const titleText = tab === "absorb" ? t("inventory.absorb")
            : tab === "convert" ? t("inventory.convert")
            : t("inventory.craft");
        setText(this.title, titleText);
        this.root.setAttribute("aria-label", titleText);
        toggleClass(this.face, "is-absorbing", tab === "absorb");
        toggleClass(this.face, "is-converting", tab === "convert");

        for (const [id, btn] of [
            ["craft", this.craftTab],
            ["absorb", this.absorbTab],
            ["convert", this.convertTab],
        ] as const) {
            const active = id === tab;
            toggleClass(btn, "is-active", active);
            btn.setAttribute("aria-selected", String(active));
        }

        if (tab === "absorb") {
            this.wall.setColumns(RARITIES.map(({ name }) => t("forge.column", { rarity: localizeText(name) })));
            this.pot.show([...this.stakes.values()]);
        } else if (tab === "convert") {
            this.wall.setColumns(RARITIES.map((_, id) => (id === SUPER_CONVERT_RARITY ? t("forge.convertColumn") : null)));
            this.pot.show([...this.convertStakes.values()]);
        } else {
            this.wall.setColumns(null);
        }
    }

    private draw(wallUpdate: "all" | "none" | Iterable<string> = "all"): void {
        if (!this.account) return;
        const { tab, load } = this;
        if (wallUpdate !== "none") {
            const left = tab === "craft"
                ? (kind: WeaponId, rarity: Rarity) =>
                      this.count(kind, rarity) - (load?.kind === kind && load.rarity === rarity ? load.count : 0)
                : (kind: WeaponId, rarity: Rarity) => this.count(kind, rarity) - this.staked(kind, rarity);
            const isIdle = tab === "absorb"
                ? () => false
                : tab === "convert"
                  ? (_count: number, rarity: Rarity) => rarity !== SUPER_CONVERT_RARITY
                  : (count: number, rarity: Rarity) => count < cost || rarity >= ECONOMY.craft.rates.length;
            if (wallUpdate === "all") this.wall.show(left, isIdle);
            else this.wall.showOnly(wallUpdate, left, isIdle);
        }

        const ready = this.ring.isRolling || (load !== null && load.count >= cost);
        this.craft.disabled = !ready;
        this.craftAll.disabled = tab !== "craft" || this.busy || this.ring.isRolling || !this.hasCraftable;
        this.craftStats.disabled = tab !== "craft" || this.busy || this.ring.isRolling;
        paint(this.craftAll, this.hasCraftable ? BLUE : GREY);
        paint(this.craft, load && ready ? RARITIES[load.rarity + 1].color : GREY);
        if (load) {
            const pity = this.account.barrels.find((b) => b.kind === load.kind && b.rarity === load.rarity)?.pity ?? 0;
            setText(this.rate, t("forge.rate", { rate: formatPercent(craftRate(load.rarity, pity)) }));
        } else if (!this.result) setText(this.rate, t("forge.rate", { rate: "?%" }));

        const absorbList = [...this.stakes.values()];
        const { exactGain } = settleAbsorbAlloy(this.account.alloySub ?? 0, absorbList);
        this.absorb.disabled = !(exactGain > 0);
        paint(this.absorb, exactGain > 0 ? RED : GREY);
        setText(this.gain, exactGain > 0 ? `+${formatAlloyAmount(exactGain)}` : "");
        setShown(this.gain, exactGain > 0);
        const sub = this.account.alloySub ?? 0;
        setText(this.balance, formatCompactAccountAlloy(this.account.alloy, sub));
        this.balancePill.title = sub > 0
            ? `${formatAccountAlloy(this.account.alloy, sub)} (${t("forge.absorbCarry", { sub: formatAlloyAmount(sub / ALLOY_SUB_SCALE) })})`
            : "";

        const convertList = [...this.convertStakes.values()];
        const convertCount = convertList.reduce((sum, s) => sum + s.count, 0);
        const convertGain = convertCount * ECONOMY.superConvert;
        this.convert.disabled = !(convertGain > 0);
        paint(this.convert, convertGain > 0 ? EMERALD : GREY);
        setText(this.convertGain, convertGain > 0 ? `+${formatAlloyAmount(convertGain)}` : "");
        setShown(this.convertGain, convertGain > 0);
        setText(this.convertBalance, formatAlloyAmount(this.account.essence ?? 0));

        this.drawLine(tab === "convert" ? convertList : absorbList);
    }

    private drawLine(stakes: readonly Stake[]): void {
        const { tab, load, result } = this;
        let text = t("forge.hint", { cost }), color = "#ffffff";
        if (tab === "absorb") {
            const [first] = stakes;
            text = !first ? t(isTouch() ? "forge.absorbHintTouch" : "forge.absorbHint")
                : stakes.length > 1 ? t("forge.pieces", { count: stakes.reduce((sum, s) => sum + s.count, 0) })
                : `${formatBarrelName(first.kind, first.rarity)} ×${first.count}`;
            if (first && stakes.length === 1) color = rarityTextColor(first.rarity);
        } else if (tab === "convert") {
            const [first] = stakes;
            if (!first) {
                const hasSuper = this.account.barrels.some((b) => b.rarity === SUPER_CONVERT_RARITY && b.count > 0);
                text = hasSuper
                    ? t(isTouch() ? "forge.convertHintTouch" : "forge.convertHint")
                    : t("forge.convertEmpty");
            } else if (stakes.length > 1) {
                text = t("forge.pieces", { count: stakes.reduce((sum, s) => sum + s.count, 0) });
                color = rarityTextColor(SUPER_CONVERT_RARITY);
            } else {
                text = `${formatBarrelName(first.kind, first.rarity)} ×${first.count}`;
                color = rarityTextColor(SUPER_CONVERT_RARITY);
            }
        } else if (result) {
            text = resultText(result);
            color = result.successes ? "#a6ffc9" : "#ffc9c9";
        } else if (load) {
            text = `${formatBarrelName(load.kind, load.rarity)} ×${load.count}`;
            color = rarityTextColor(load.rarity);
        }
        setText(this.line, text);
        setStyle(this.line, "color", color);
    }

    // Crafting

    private setLoad(load: Stake | null): void {
        this.load = load;
        this.result = null;
        this.ring.show(load);
    }

    /** Five more of them, or as many as there are. The ring holds one stack at a time. */
    private fill(kind: WeaponId, rarity: Rarity, all: boolean): void {
        if (this.ring.isRolling || this.busy || rarity >= ECONOMY.craft.rates.length) return;
        const have = this.count(kind, rarity);
        if (have < cost) return;
        const { load } = this;
        const lying = load?.kind === kind && load.rarity === rarity ? load.count : 0;
        // Survivors of a failure are filled up to five first
        const next = (Math.floor(lying / cost) + 1) * cost;
        if (!all && next > have) return;
        const dirty = new Set<string>([`${kind}:${rarity}`]);
        if (load) dirty.add(`${load.kind}:${load.rarity}`);
        this.setLoad({ kind, rarity, count: all ? have : next });
        this.draw(dirty);
    }

    private takeBack(): void {
        if (this.ring.isRolling || this.busy) return;
        const prev = this.load;
        this.setLoad(null);
        this.draw(prev ? [`${prev.kind}:${prev.rarity}`] : "none");
    }

    private playerName(): string {
        if (this.host.playerName) return this.host.playerName();
        try {
            return window.localStorage.getItem("name") ?? "";
        } catch {
            return "";
        }
    }

    private pressCraft(): void {
        if (this.ring.isRolling) return this.ring.skip();
        const { load } = this;
        if (!load || load.count < cost || this.busy) return;
        const { kind, rarity, count } = load;
        this.result = null;
        this.ring.roll(rollTime(kind, rarity, (kind, rarity) => this.count(kind, rarity)), (summary) => {
            const left = summary.successes ? 0 : count - summary.lost;
            this.load = left > 0 ? { kind, rarity, count: left } : null;
            this.result = summary;
            if (summary.successes) this.ring.present(kind, (rarity + 1) as Rarity, summary.successes);
            this.update(currentAccount!);
        });
        this.draw("none");
        void this.submit("craft", { kind, rarity, count, name: this.playerName() }).then((answer) => {
            if (answer) this.account = answer.account;
            this.ring.finish(answer?.summary ?? null);
            if (!answer) this.draw("none");
        });
    }

    private openCraftStats(): void {
        if (this.tab !== "craft" || this.busy || this.ring.isRolling) return;
        const totals = this.account?.craftTotals ?? currentAccount?.craftTotals ?? [];
        this.openSubview(buildCraftStatsView(totals, () => this.closeSubview()));
    }

    private pressCraftAll(): void {
        if (this.craftAll.disabled) return;
        const { keep, minLoss, maxLoss } = ECONOMY.craft;
        confirmDialog({
            title: t("forge.askCraftAll"),
            text: t("forge.craftAllText", { keep, minLoss, maxLoss }),
            ok: t("inventory.craft"),
            cancel: t("inventory.cancel"),
        }, () => void this.submitCraftAll());
    }

    private async submitCraftAll(): Promise<void> {
        if (this.craftAll.disabled || !this.root.isConnected) return;
        this.takeBack();
        this.craftAll.disabled = true;
        const answer = await this.submit("craft-all", { name: this.playerName() });
        if (!this.root.isConnected) return;
        if (!answer) return this.draw("none");
        this.update(answer.account);
        if (answer.summary) this.openSubview(buildCraftResultView(answer.summary, () => this.closeSubview()));
    }

    // Absorbing & Super Conversion

    /** Puts exactly `count` of a stack in, or all there is; 0 takes it back. */
    private stake(kind: WeaponId, rarity: Rarity, count: number, redraw = true): void {
        if (this.busy || this.tab === "craft") return;
        if (this.tab === "convert" && rarity !== SUPER_CONVERT_RARITY) return;
        const map = this.activeStakes();
        const key = `${kind}:${rarity}`;
        const next = Math.min(count, this.count(kind, rarity));
        if (next > 0) map.set(key, { kind, rarity, count: next });
        else map.delete(key);
        this.pot.show([...map.values()]);
        if (redraw) this.draw([key]);
    }

    /** Everything of a rarity that no loadout needs; once it is all in, the same button takes it out again. */
    private stakeColumn(rarity: Rarity): void {
        if (this.busy || this.tab === "craft") return;
        if (this.tab === "convert" && rarity !== SUPER_CONVERT_RARITY) return;
        const map = this.activeStakes();
        const spare = this.account.barrels.flatMap(({ kind, rarity: own, count }) => {
            const left = own === rarity ? count - neededBarrels(this.account, kind, rarity) : 0;
            return left > 0 ? [{ kind, rarity, count: left }] : [];
        });
        const isIn = spare.every(({ kind, count }) => (map.get(`${kind}:${rarity}`)?.count ?? 0) >= count);
        const dirty: string[] = [];
        for (const { kind, count } of spare) {
            const key = `${kind}:${rarity}`;
            dirty.push(key);
            if (isIn) map.delete(key);
            else map.set(key, { kind, rarity, count: Math.max(count, map.get(key)?.count ?? 0) });
        }
        this.pot.show([...map.values()]);
        this.draw(dirty);
    }

    private pressAbsorb(): void {
        const stacks = [...this.stakes.values()];
        if (!stacks.length || this.busy) return;
        const reasons = [
            ...(stacks.some((s) => s.rarity >= PRECIOUS) ? [t("forge.askPrecious", { rarity: localizeText(RARITIES[PRECIOUS].name) })] : []),
            ...(stacks.some((s) => this.count(s.kind, s.rarity) - s.count < neededBarrels(this.account, s.kind, s.rarity)) ? [t("forge.askNeeded")] : []),
        ];
        if (!reasons.length) return void this.melt(stacks);
        confirmDialog({
            title: t("forge.ask"),
            text: [...reasons, t("forge.askGone")].join(getCatalogLocale() === "zh" ? "" : " "),
            ok: t("inventory.absorb"),
            cancel: t("inventory.cancel"),
        }, () => void this.melt(stacks));
    }

    private async melt(stacks: readonly Stake[]): Promise<void> {
        const { exactGain } = settleAbsorbAlloy(this.account.alloySub ?? 0, stacks);
        toggleClass(this.pot.root, "is-waiting", true);
        const answer = await this.submit("absorb", { stacks });
        toggleClass(this.pot.root, "is-waiting", false);
        if (!answer) return;
        this.stakes.clear();
        this.pot.melt();
        this.update(answer.account);
        flyAlloyBadge(this.absorb, this.balancePill, exactGain);
    }

    private pressConvert(): void {
        const stacks = [...this.convertStakes.values()];
        if (!stacks.length || this.busy) return;
        const count = stacks.reduce((sum, s) => sum + s.count, 0);
        const gain = count * ECONOMY.superConvert;
        const reasons = [
            t("forge.askConvertSuper", { count, gain: formatAlloyAmount(gain) }),
            ...(stacks.some((s) => this.count(s.kind, s.rarity) - s.count < neededBarrels(this.account, s.kind, s.rarity))
                ? [t("forge.askConvertNeeded")]
                : []),
            t("forge.askConvertGone"),
        ];
        confirmDialog({
            title: t("forge.askConvert"),
            text: reasons.join(getCatalogLocale() === "zh" ? "" : " "),
            ok: t("inventory.convert"),
            cancel: t("inventory.cancel"),
        }, () => void this.submitConvert(stacks));
    }

    private async submitConvert(stacks: readonly Stake[]): Promise<void> {
        const gain = stacks.reduce((sum, s) => sum + s.count, 0) * ECONOMY.superConvert;
        toggleClass(this.pot.root, "is-waiting", true);
        const answer = await this.submit("convert", { stacks });
        toggleClass(this.pot.root, "is-waiting", false);
        if (!answer) return;
        this.convertStakes.clear();
        this.pot.melt();
        this.update(answer.account);
        flyAlloyBadge(this.convert, this.convertBalancePill, gain, ICONS.essence, "is-essence");
    }
}
