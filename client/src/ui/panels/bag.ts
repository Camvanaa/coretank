import { RARITIES, WEAPONS, WEAPON_BY_ID, type Rarity, type WeaponId } from "../../../../shared/src";
import type { Account, BarrelStack } from "../../../../shared/src/account";
import {
    createElementFilterBar,
    matchesElementFilter,
    matchesElementSearch,
    type ElementFilterValue,
} from "../../elements/ui";
import { localizeText, t } from "../../i18n";
import { el, isTouch, setShown, setText } from "../arena/dom";
import { SILHOUETTES } from "../arena/icons";
import { createBarrelCell, rarityTextColor } from "../components/barrelCell";
import { button, icon, setPlaceholder } from "../home/parts";
import { barrelTip, neededBarrels, tipStat, tipStats } from "./barrelTip";
import { Panel, type PanelHost } from "./frame";

const STACKED = "coretank:bagStacked";
const ORDER = new Map(WEAPONS.map(({ id }, i) => [id, i]));

/** The colour of a rarity as text on the bright face of a panel, where deep ones would sink into their outline. */
function headColor(rarity: Rarity): string {
    return rarity === 4 ? "#ff7b7b" : rarity === 6 ? "#ff7aa8" : rarityTextColor(rarity);
}

/** The heading of a group: its name between two lines. */
export function sectionHead(name: string, color = "#ffffff"): HTMLElement {
    return el("h3", "pn-section ol-thin", { style: `--sc:${color}` }, [name]);
}

function matches(kind: WeaponId, wanted: string): boolean {
    if (!wanted) return true;
    const { zh, en } = WEAPON_BY_ID[kind].name;
    return [zh, en, en.replace(/ /g, "")].some((name) => name.toLowerCase().includes(wanted)) || matchesElementSearch(kind, wanted);
}

/** Every barrel the account owns (`I`), from the highest rarity down, or one cell for each weapon. */
export class BagPanel extends Panel {
    private readonly hint = el("p", "pn-hint ol-thin", {}, [t(isTouch() ? "bag.hintTouch" : "bag.hint")]);
    private readonly stack = button("pn-check", () => this.setStacked(!this.stacked), [
        el("span", "pn-check-box", {}, [icon(SILHOUETTES.check, "pn-check-ico")]),
        el("span", "ol-thin", {}, [t("bag.stack")]),
    ]);
    private readonly search = el("input", "pn-search", { type: "search", maxlength: 24, autocomplete: "off", spellcheck: "false", enterkeyhint: "done" });
    private readonly elemFilterBar: ReturnType<typeof createElementFilterBar>;
    private readonly list = el("div", "pn-scroll pn-bag");
    private readonly empty = el("p", "pn-empty ol-thin");
    private stacked = false;
    private elementFilter: ElementFilterValue = "all";
    private account!: Account;
    /** From the highest rarity down. */
    private barrels: BarrelStack[] = [];
    private drawn = "";

    public constructor(host: PanelHost) {
        super("bag", host, "inventory.title");
        try { this.stacked = window.localStorage.getItem(STACKED) === "1"; } catch {}
        setPlaceholder(this.search, t("bag.search"));
        this.stack.setAttribute("role", "checkbox");
        this.search.addEventListener("input", () => this.draw());
        // While the field has the keyboard, the game does not
        this.search.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) this.search.blur(); });
        this.elemFilterBar = createElementFilterBar("all", (next) => {
            if (this.elementFilter === next) return;
            this.elementFilter = next;
            this.elemFilterBar.setSelected(next);
            this.list.scrollTop = 0;
            this.draw();
        });
        this.body.append(this.hint, el("div", "pn-tools", {}, [this.stack, this.search]), this.elemFilterBar.root, this.list);

        const cellAt = (target: Element) => target.closest("[data-stack]");
        this.describe(this.list, cellAt, (cell) => this.content(cell));
        this.list.addEventListener("click", ({ target }) => {
            const cell = target instanceof Element ? cellAt(target) : null;
            if (!(cell instanceof HTMLElement)) return this.tip.hide();
            const { kind, rarity } = this.what(cell);
            if (isTouch()) {
                const content = this.content(cell);
                content.push(button("ab ab-blue pn-tip-go", () => host.openHangar(kind, rarity), [t("bag.toHangar")]));
                this.tip.show(cell, content, { pin: true });
            } else if (!this.stacked) host.openHangar(kind, rarity);
        });
    }

    private what(cell: HTMLElement): { kind: WeaponId; rarity: Rarity } {
        return { kind: cell.dataset.stack as WeaponId, rarity: Number(cell.dataset.rarity) as Rarity };
    }

    private content(cell: HTMLElement): HTMLElement[] {
        const { kind, rarity } = this.what(cell);
        const nodes = barrelTip(kind, rarity);
        const mounted = neededBarrels(this.account, kind, rarity);
        if (mounted) tipStats(nodes).append(tipStat(t("bag.mounted"), `×${mounted}`, "#8fd8ff"));
        if (this.stacked) {
            const each = this.barrels.filter((b) => b.kind === kind).sort((a, b) => b.rarity - a.rarity);
            nodes.push(el("div", "pn-tip-each ol-thin", {}, each.map((b) => el("span", "", { style: `color:${rarityTextColor(b.rarity)}` }, [
                `${localizeText(RARITIES[b.rarity].name)} ×${b.count}`,
            ]))));
        }
        return nodes;
    }

    private setStacked(on: boolean): void {
        this.stacked = on;
        try { window.localStorage.setItem(STACKED, on ? "1" : "0"); } catch {}
        this.list.scrollTop = 0;
        this.draw();
    }

    protected update(account: Account): void {
        this.account = account;
        this.barrels = account.barrels
            .filter((b) => b.count > 0)
            .sort((a, b) => b.rarity - a.rarity || ORDER.get(a.kind)! - ORDER.get(b.kind)!);
        this.draw();
    }

    /** Escape leaves the search first. */
    public override escape(): boolean {
        if (super.escape()) return true;
        if (document.activeElement !== this.search && !this.search.value) return false;
        this.search.value = "";
        this.search.blur();
        this.draw();
        return true;
    }

    private draw(): void {
        const { stacked, elementFilter } = this;
        const wanted = this.search.value.trim().toLowerCase();
        const shown = this.barrels.filter((b) => matchesElementFilter(b.kind, elementFilter) && matches(b.kind, wanted));
        const key = JSON.stringify([stacked, elementFilter, shown.map((b) => [b.kind, b.rarity, b.count])]);
        this.stack.setAttribute("aria-checked", String(stacked));
        this.hint.style.visibility = stacked && !isTouch() ? "hidden" : "";
        if (key === this.drawn) return;
        this.drawn = key;
        this.tip.hide();

        const grid = (barrels: readonly BarrelStack[]) => el("div", "pn-grid", {}, barrels.map(({ kind, rarity, count }) =>
            createBarrelCell({ kind, rarity, count, named: true, pressable: true })
        ));
        const { scrollTop } = this.list;
        if (stacked) {
            // Sorted by rarity, so the first of a kind is the best
            const best = WEAPONS.flatMap(({ id }) => {
                const own = shown.filter((b) => b.kind === id);
                return own.length ? [{ ...own[0], count: own.reduce((sum, b) => sum + b.count, 0) }] : [];
            });
            this.list.replaceChildren(grid(best));
        } else {
            this.list.replaceChildren(...[...RARITIES].reverse().flatMap(({ id, name }) => {
                const own = shown.filter((b) => b.rarity === id);
                return own.length ? [sectionHead(localizeText(name), headColor(id)), grid(own)] : [];
            }));
        }
        setText(this.empty, t(this.barrels.length ? "bag.noMatch" : "inventory.noBarrels"));
        setShown(this.empty, !shown.length);
        this.list.append(this.empty);
        this.list.scrollTop = scrollTop;
    }
}
