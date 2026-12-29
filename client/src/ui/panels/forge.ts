import { ECONOMY, RARITIES, WEAPON_BY_ID, canCraftAll, craftRate, type Rarity, type WeaponId } from "../../../../shared/src";
import type { Account, CraftSummary, CraftTotal } from "../../../../shared/src/account";
import { account as currentAccount } from "../../account";
import { formatBarrelName, formatPercent, getCatalogLocale, localizeText, t } from "../../i18n";
import { el, isTouch, paint, setShown, setStyle, setText, toggleClass } from "../arena/dom";
import { SILHOUETTES } from "../arena/icons";
import { flyAlloyBadge } from "../components/alloyFly";
import { createBarrelCell, createCountTag, rarityTextColor } from "../components/barrelCell";
import { confirmDialog } from "../components/confirmDialog";
import { button, icon } from "../home/parts";
import { openOverlay } from "../overlay";
import { AbsorbPot, type Stake } from "./absorbPot";
import { barrelTip, neededBarrels } from "./barrelTip";
import { CraftRing, rollTime } from "./craftRing";
import { Panel, type PanelHost } from "./frame";
import { BarrelWall } from "./wall";

const { cost } = ECONOMY.craft;
/** From Mythic on, absorbing asks first. */
const PRECIOUS = 5;
const RED = "#bb5555";
const GREY = "#aaaaaa";
const BLUE = "#00b2e1";

function resultText({ successes, lost }: CraftSummary): string {
    return t("inventory.result", { successes, lost });
}

function loadoutNames(list: readonly string[]): string {
    const zh = getCatalogLocale() === "zh";
    const names = list.slice(0, 3).map(name => zh ? `「${name}」` : `“${name}”`).join(zh ? "" : ", ");
    return list.length > 3 ? t("forge.moreLoadouts", { names, count: list.length }) : names;
}

function showCraftResult(summary: CraftSummary): void {
    const title = t("forge.result");
    const close = button("ab ab-gray", () => dialog.close(), [t("menu.close")]);
    const cells = summary.gained?.map(({ kind, rarity, count }) => {
        const cell = createBarrelCell({ kind, rarity, count, named: true });
        if (count === 1) cell.append(createCountTag(count));
        return el("div", "pn-crafted", {}, [cell, el("span", "ol-thin", {
            style: `color:${rarityTextColor(rarity)}`,
        }, [localizeText(RARITIES[rarity].name)])]);
    });
    const notes = [];
    if (summary.refilled?.length) notes.push(t("forge.refilled", { names: loadoutNames(summary.refilled) }));
    if (summary.unfit?.length) notes.push(t("forge.unfit", { names: loadoutNames(summary.unfit) }));
    const root = el("section", "ct-dialog pn-craft-result", { role: "dialog", "aria-modal": "true", "aria-label": title }, [
        el("div", "ap ct-dialog-card", {}, [
            el("h2", "ol", {}, [title]),
            el("p", "ol-thin", {}, [resultText(summary)]),
            cells?.length ? el("div", "pn-scroll pn-gained", {}, cells) : el("p", "", {}, [t("forge.noGain")]),
            ...notes.map(text => el("p", "ol-thin", {}, [text])),
            el("div", "ct-dialog-actions", {}, [close]),
        ]),
    ]);
    const dialog = openOverlay({ root });
    close.focus({ preventScroll: true });
}

function showCraftStats(totals: readonly CraftTotal[]): void {
    const title = t("forge.statsTitle");
    const close = button("ab ab-gray", () => dialog.close(), [t("menu.close")]);
    const valid = totals.filter((e) => (e.successes > 0 || e.lost > 0) && WEAPON_BY_ID[e.kind] && RARITIES[e.rarity]);
    const totalSuccesses = valid.reduce((s, e) => s + e.successes, 0);
    const totalLost = valid.reduce((s, e) => s + e.lost, 0);

    const bodyNodes: HTMLElement[] = [
        el("p", "pn-stats-total ol-thin", {}, [t("forge.statsTotal", { successes: totalSuccesses, lost: totalLost })]),
    ];

    if (!valid.length) {
        bodyNodes.push(el("p", "pn-stats-empty ol-thin", {}, [t("forge.statsEmpty")]));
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

        bodyNodes.push(
            el("div", "pn-scroll pn-stats-scroll", {}, [
                el("div", "pn-stats-sub ol-thin", {}, [t("forge.statsTierHead")]),
                tierTable,
                el("div", "pn-stats-sub ol-thin", {}, [t("forge.statsBarrelHead")]),
                barrelTable,
            ])
        );
    }

    const root = el("section", "ct-dialog pn-craft-result pn-craft-stats", { role: "dialog", "aria-modal": "true", "aria-label": title }, [
        el("div", "ap ct-dialog-card", {}, [
            el("h2", "ol", {}, [title]),
            ...bodyNodes,
            el("div", "ct-dialog-actions", {}, [close]),
        ]),
    ]);
    const dialog = openOverlay({ root });
    close.focus({ preventScroll: true });
}

/** Crafting (`G`), and on its other side absorbing. Both take their barrels from the same wall. */
export class ForgePanel extends Panel {
    private absorbing = false;
    private account!: Account;
    /** By kind and rarity. */
    private owned = new Map<string, number>();
    private wallInitialized = false;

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
    private readonly stakes = new Map<string, Stake>();

    private readonly line = el("p", "pn-line ol-thin", { role: "status" });
    private readonly turn = button("ab pn-turn", () => this.turnOver());
    private readonly stage = el("div", "pn-stage", {}, [
        el("div", "pn-round", {}, [this.ring.root, this.pot.root]),
        el("div", "pn-side is-craft", {}, [this.craft, this.rate, this.craftAll, this.craftStats]),
        el("div", "pn-side is-absorb", {}, [this.absorb, this.balancePill]),
    ]);
    private readonly wall = new BarrelWall({
        press: (kind, rarity, all) => {
            if (this.absorbing) this.stake(kind, rarity, all ? Infinity : this.staked(kind, rarity) + 1);
            else this.fill(kind, rarity, all);
        },
        hold: (kind, rarity) => {
            if (this.absorbing) this.stake(kind, rarity, this.staked(kind, rarity) + 1);
            else this.fill(kind, rarity, true);
            return this.absorbing;
        },
        column: (rarity) => this.stakeColumn(rarity),
    });

    public constructor(host: PanelHost) {
        super("craft", host, "inventory.craft");
        this.head.prepend(this.turn);
        this.body.append(this.stage, this.line, this.wall.root);
        this.describe(this.wall.root, (target) => target.closest(".pn-plate"), (plate) => {
            const kind = plate.dataset.kind as WeaponId, rarity = Number(plate.dataset.at) as Rarity;
            const nodes = barrelTip(kind, rarity);
            if (!this.count(kind, rarity)) nodes.splice(2, nodes.length, el("div", "pn-tip-none ol-thin", {}, [t("forge.none")]));
            return nodes;
        });
        // Whoever clicks through the wall wants to see it
        this.wall.root.addEventListener("pointerdown", () => this.tip.hide());
        this.showSide();
    }

    private count(kind: WeaponId, rarity: number): number {
        return this.owned.get(`${kind}:${rarity}`) ?? 0;
    }

    private staked(kind: WeaponId, rarity: Rarity): number {
        return this.stakes.get(`${kind}:${rarity}`)?.count ?? 0;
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
        for (const { kind, rarity, count } of [...this.stakes.values()]) {
            if (this.count(kind, rarity) < count) {
                dirty?.add(`${kind}:${rarity}`);
                this.stake(kind, rarity, count, false);
            }
        }
        if (dirty) this.draw(dirty);
        else {
            this.wallInitialized = true;
            this.draw("all");
        }
    }

    public override closed(): void {
        super.closed();
        this.ring.stop();
        this.wall.destroy();
    }

    private turnOver(): void {
        if (this.ring.isRolling || this.busy) return;
        this.absorbing = !this.absorbing;
        this.showSide();
        this.draw("all");
    }

    private showSide(): void {
        const { absorbing } = this;
        const [now, other] = [t("inventory.absorb"), t("inventory.craft")];
        setText(this.title, absorbing ? now : other);
        this.turn.replaceChildren(icon(SILHOUETTES.turn, "pn-turn-ico"), absorbing ? other : now);
        this.root.setAttribute("aria-label", absorbing ? now : other);
        toggleClass(this.face, "is-absorbing", absorbing);
        this.wall.setColumns(absorbing ? RARITIES.map(({ name }) => t("forge.column", { rarity: localizeText(name) })) : null);
    }

    private draw(wallUpdate: "all" | "none" | Iterable<string> = "all"): void {
        if (!this.account) return;
        const { absorbing, load } = this;
        if (wallUpdate !== "none") {
            const left = absorbing
                ? (kind: WeaponId, rarity: Rarity) => this.count(kind, rarity) - this.staked(kind, rarity)
                : (kind: WeaponId, rarity: Rarity) =>
                      this.count(kind, rarity) - (load?.kind === kind && load.rarity === rarity ? load.count : 0);
            const isIdle = absorbing
                ? () => false
                : (count: number, rarity: Rarity) => count < cost || rarity >= ECONOMY.craft.rates.length;
            if (wallUpdate === "all") this.wall.show(left, isIdle);
            else this.wall.showOnly(wallUpdate, left, isIdle);
        }

        const ready = this.ring.isRolling || (load !== null && load.count >= cost);
        this.craft.disabled = !ready;
        this.craftAll.disabled = absorbing || this.busy || this.ring.isRolling || !this.hasCraftable;
        this.craftStats.disabled = absorbing || this.busy || this.ring.isRolling;
        paint(this.craftAll, this.hasCraftable ? BLUE : GREY);
        paint(this.craft, load && ready ? RARITIES[load.rarity + 1].color : GREY);
        if (load) {
            const pity = this.account.barrels.find((b) => b.kind === load.kind && b.rarity === load.rarity)?.pity ?? 0;
            setText(this.rate, t("forge.rate", { rate: formatPercent(craftRate(load.rarity, pity)) }));
        } else if (!this.result) setText(this.rate, t("forge.rate", { rate: "?%" }));

        const stakes = [...this.stakes.values()];
        const alloy = stakes.reduce((sum, s) => sum + s.count * ECONOMY.absorb[s.rarity], 0);
        this.absorb.disabled = !alloy;
        paint(this.absorb, alloy ? RED : GREY);
        setText(this.gain, alloy ? `+${alloy}` : "");
        setShown(this.gain, alloy > 0);
        setText(this.balance, String(this.account.alloy));
        this.drawLine(stakes);
    }

    private drawLine(stakes: readonly Stake[]): void {
        const { load, result } = this;
        let text = t("forge.hint", { cost }), color = "#ffffff";
        if (this.absorbing) {
            const [first] = stakes;
            text = !first ? t(isTouch() ? "forge.absorbHintTouch" : "forge.absorbHint")
                : stakes.length > 1 ? t("forge.pieces", { count: stakes.reduce((sum, s) => sum + s.count, 0) })
                : `${formatBarrelName(first.kind, first.rarity)} ×${first.count}`;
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
        void this.submit("craft", { kind, rarity, count }).then((answer) => {
            if (answer) this.account = answer.account;
            this.ring.finish(answer?.summary ?? null);
            if (!answer) this.draw("none");
        });
    }

    private openCraftStats(): void {
        if (this.absorbing || this.busy || this.ring.isRolling) return;
        const totals = this.account?.craftTotals ?? currentAccount?.craftTotals ?? [];
        showCraftStats(totals);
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
        const answer = await this.submit("craft-all", {});
        if (!this.root.isConnected) return;
        if (!answer) return this.draw("none");
        this.update(answer.account);
        if (answer.summary) showCraftResult(answer.summary);
    }

    // Absorbing

    /** Puts exactly `count` of a stack in, or all there is; 0 takes it back. */
    private stake(kind: WeaponId, rarity: Rarity, count: number, redraw = true): void {
        if (this.busy) return;
        const key = `${kind}:${rarity}`;
        const next = Math.min(count, this.count(kind, rarity));
        if (next > 0) this.stakes.set(key, { kind, rarity, count: next });
        else this.stakes.delete(key);
        this.pot.show([...this.stakes.values()]);
        if (redraw) this.draw([key]);
    }

    /** Everything of a rarity that no loadout needs; once it is all in, the same button takes it out again. */
    private stakeColumn(rarity: Rarity): void {
        if (this.busy) return;
        const spare = this.account.barrels.flatMap(({ kind, rarity: own, count }) => {
            const left = own === rarity ? count - neededBarrels(this.account, kind, rarity) : 0;
            return left > 0 ? [{ kind, rarity, count: left }] : [];
        });
        const isIn = spare.every(({ kind, count }) => this.staked(kind, rarity) >= count);
        const dirty: string[] = [];
        for (const { kind, count } of spare) {
            const key = `${kind}:${rarity}`;
            dirty.push(key);
            if (isIn) this.stakes.delete(key);
            else this.stakes.set(key, { kind, rarity, count: Math.max(count, this.staked(kind, rarity)) });
        }
        this.pot.show([...this.stakes.values()]);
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
        const alloy = stacks.reduce((sum, s) => sum + s.count * ECONOMY.absorb[s.rarity], 0);
        toggleClass(this.pot.root, "is-waiting", true);
        const answer = await this.submit("absorb", { stacks });
        toggleClass(this.pot.root, "is-waiting", false);
        if (!answer) return;
        this.stakes.clear();
        this.pot.melt();
        this.update(answer.account);
        flyAlloyBadge(this.absorb, this.balancePill, alloy);
    }
}
