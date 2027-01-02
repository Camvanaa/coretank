import { BASIC_CORES, CORE_BY_ID, ECONOMY, STANDARD_WEAPONS, WEAPON_BY_ID, WEIGHT_CLASS_LABELS, type CoreId, type WeaponId } from "../../../../shared/src";
import type { Account } from "../../../../shared/src/account";
import { localizeText, t } from "../../i18n";
import { el, isTouch, noFocus, setText, toggleClass } from "../arena/dom";
import { SILHOUETTES } from "../arena/icons";
import { BarFill } from "../components/bar";
import { createBarrelCell, createCountTag } from "../components/barrelCell";
import { attachCellLabel } from "../components/cellLabel";
import { coreCellName } from "../components/cellNames";
import { confirmDialog } from "../components/confirmDialog";
import { createCoreEmblemCanvas } from "../components/coreCard";
import { button, icon } from "../home/parts";
import { sectionHead } from "./bag";
import { barrelTip, tipName, tipStat } from "./barrelTip";
import { renderKeywordNodes } from "../components/keywordText";
import { Panel, type PanelHost } from "./frame";

interface Ware {
    readonly type: "core" | "barrel";
    readonly item: CoreId | WeaponId;
    readonly price: number;
    readonly node: HTMLButtonElement;
    owned: number;
}

/** Basic 4★ core unlocks and Common barrels for Alloy, only on the home page. */
export class ShopPanel extends Panel {
    private readonly pvp = new BarFill(0);
    private readonly pvpText = el("span", "ol-thin");
    private readonly pvpBar = el("div", "ah-pvp-bar", { role: "progressbar", "aria-valuemin": "0" }, [this.pvp.root, this.pvpText]);
    private readonly cores = BASIC_CORES.map(({ id }) => this.ware("core", id, ECONOMY.corePrice, createCoreEmblemCanvas(id, 56).el));
    private readonly barrels = STANDARD_WEAPONS.map(({ id }) => this.ware("barrel", id, ECONOMY.barrelPrice, createBarrelCell({ kind: id, rarity: 0, named: true })));
    private readonly wares: readonly Ware[] = [...this.cores, ...this.barrels];
    private account!: Account;

    public constructor(host: PanelHost) {
        super("shop", host, "inventory.shop");
        const grid = (wares: readonly Ware[]) => el("div", "pn-grid", {}, wares.map(({ node }) => node));
        const list = el("div", "pn-scroll pn-shop", {}, [
            this.section(t("inventory.shopCores"), ECONOMY.corePrice),
            grid(this.cores),
            this.section(t("inventory.shopBarrels"), ECONOMY.barrelPrice),
            grid(this.barrels),
        ]);
        this.body.append(this.pvpBar, list);
        const find = (target: Element) => target.closest(".pn-ware");
        this.describe(list, find, (node) => this.content(this.wares.find((w) => w.node === node)!));
        list.addEventListener("click", ({ target }) => {
            const ware = target instanceof Element && this.wares.find(({ node }) => node === find(target));
            if (!ware) return this.tip.hide();
            if (!isTouch()) return this.ask(ware);
            const label = ware.type === "core" && ware.owned >= 1
                ? t("shop.unlocked")
                : `${t(ware.type === "core" ? "shop.unlock" : "inventory.shopBuy")} · ${ware.price}`;
            const buy = button("ab ab-green pn-tip-go", () => void this.buy(ware), [label]);
            buy.disabled = this.obstacle(ware) !== "";
            this.tip.show(ware.node, [...this.content(ware), buy], { pin: true });
        });
    }

    /** All wares of a kind cost the same, so the price stands in the heading. */
    private section(name: string, price: number): HTMLElement {
        const head = sectionHead(name);
        head.append(el("span", "pn-price", {}, [icon(SILHOUETTES.alloy, "pn-alloy"), String(price)]));
        return head;
    }

    private ware(type: Ware["type"], item: CoreId | WeaponId, price: number, picture: HTMLElement): Ware {
        const name = localizeText(type === "core" ? CORE_BY_ID[item as CoreId].name : WEAPON_BY_ID[item as WeaponId].name);
        const lbl = type === "core" ? el("span", "ct-cell-lbl ol-thin") : null;
        const node = el("button", `ct-cell pn-ware is-${type}`, { type: "button", [`data-buy-${type}`]: item, "aria-label": `${name} · ${t("inventory.cost", { price })}` }, [
            picture,
            ...(lbl ? [lbl] : []),
        ]);
        if (lbl) attachCellLabel(node, lbl, { getText: () => coreCellName(item as CoreId) });
        noFocus(node);
        return { type, item, price, node, owned: -1 };
    }

    protected update(account: Account): void {
        this.account = account;
        const { pvpAlloy, pvpCap } = account;
        this.pvp.set(pvpAlloy / pvpCap);
        setText(this.pvpText, pvpAlloy >= pvpCap ? t("account.pvpFull") : t("account.pvpToday", { amount: pvpAlloy, cap: pvpCap }));
        this.pvpBar.title = t("account.pvpHint", { cap: pvpCap });
        this.pvpBar.setAttribute("aria-valuemax", String(pvpCap));
        this.pvpBar.setAttribute("aria-valuenow", String(pvpAlloy));
        for (const ware of this.wares) {
            const owned = ware.type === "core"
                ? (account.cores.some((u) => u.core === ware.item) ? 1 : 0)
                : account.barrels.find((b) => b.kind === ware.item && b.rarity === 0)?.count ?? 0;
            if (owned !== ware.owned) {
                ware.owned = owned;
                ware.node.querySelector(":scope > .ct-cell-qty")?.remove();
                if (owned) {
                    ware.node.append(
                        ware.type === "core"
                            ? el("span", "ct-cell-qty ol-thin", {}, [t("shop.unlocked")])
                            : createCountTag(owned)
                    );
                }
            }
            toggleClass(ware.node, "is-idle", this.obstacle(ware) !== "");
        }
    }

    /** Why it cannot be bought now, or "". */
    private obstacle({ type, price, owned }: Ware): string {
        if (type === "core" && owned >= 1) return t("shop.unlocked");
        return this.account.alloy < price ? t("inventory.funds") : "";
    }

    private content(ware: Ware): HTMLElement[] {
        const obstacle = this.obstacle(ware);
        const problem = obstacle ? [el("div", "pn-tip-none is-bad ol-thin", {}, [obstacle])] : [];
        if (ware.type === "barrel") return [...barrelTip(ware.item as WeaponId, 0), ...problem];
        const core = CORE_BY_ID[ware.item as CoreId];
        const unlocked = ware.owned >= 1;
        return [
            tipName(localizeText(core.name)),
            el("p", "pn-tip-text", {}, renderKeywordNodes(localizeText(core.description))),
            el("div", "pn-tip-stats", {}, [
                tipStat(t("shop.weight"), localizeText(WEIGHT_CLASS_LABELS[core.weightClass]), "#ffc67d"),
                tipStat("F", localizeText(core.activeSkill.name), "#8fd8ff"),
                tipStat(t("shop.passive"), localizeText(core.passiveSkill.name), "#ffe869"),
                tipStat(t("shop.status"), t(unlocked ? "shop.unlocked" : "shop.locked"), unlocked ? "#6ee7a8" : "#c9d3e0"),
            ]),
            ...problem,
        ];
    }

    /** Unlocking a core costs more than a day's PvP Alloy, so it takes a confirmation click. */
    private ask(ware: Ware): void {
        if (this.obstacle(ware)) return;
        if (ware.type === "barrel") return void this.buy(ware);
        this.tip.hide();
        confirmDialog({
            title: t("shop.ask", { name: localizeText(CORE_BY_ID[ware.item as CoreId].name) }),
            text: t("shop.askText", { price: ware.price }),
            ok: t("shop.unlock"),
            cancel: t("inventory.cancel"),
            tone: "primary",
        }, () => void this.buy(ware));
    }

    private async buy(ware: Ware): Promise<void> {
        const answer = await this.submit("buy", { type: ware.type, item: ware.item });
        if (!answer) return;
        this.update(answer.account);
        this.tip.hide();
        ware.node.classList.remove("is-bought");
        void ware.node.offsetWidth;
        ware.node.classList.add("is-bought");
    }
}
