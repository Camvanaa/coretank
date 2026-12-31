import { RARITIES, WEAPONS, WEAPON_BY_ID, type Rarity, type WeaponId } from "../../../../shared/src";
import type { Account, BarrelStack } from "../../../../shared/src/account";
import { matchesElementSearch } from "../../elements/ui";
import { localizeText, t } from "../../i18n";
import { el, isTouch, setShown, setText } from "../arena/dom";
import { SILHOUETTES } from "../arena/icons";
import { createBarrelCell, rarityTextColor, setCellCount } from "../components/barrelCell";
import { button, icon, setPlaceholder } from "../home/parts";
import { barrelTip, neededBarrels, tipStat, tipStats } from "./barrelTip";
import { Panel, createSearchField, type PanelHost } from "./frame";

const STACKED = "coretank:bagStacked";
const ORDER = new Map(WEAPONS.map(({ id }, i) => [id, i]));

/** Vibrant rarity colour for section headings on the blue inventory card, matching florr's outlined rarity dividers. */
function headColor(rarity: Rarity): string {
    if (rarity === 2) return "#6b73ff";
    if (rarity === 3) return "#a84dff";
    return RARITIES[rarity]?.color ?? "#ffffff";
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

function syncChildren(parent: HTMLElement, desired: readonly Node[]): void {
    const want = new Set(desired);
    for (let node = parent.firstChild; node; ) {
        const next = node.nextSibling;
        if (!want.has(node)) node.remove();
        node = next;
    }
    for (let i = 0; i < desired.length; i++) {
        const target = desired[i];
        const current = parent.childNodes[i];
        if (current !== target) parent.insertBefore(target, current ?? null);
    }
}

/** Every barrel the account owns (`I`), from the highest rarity down, or one cell for each weapon. */
export class BagPanel extends Panel {
    private readonly stack = button("pn-check", () => this.setStacked(!this.stacked), [
        el("span", "pn-check-box", {}, [icon(SILHOUETTES.check, "pn-check-ico")]),
        el("span", "ol-thin", {}, [t("bag.stack")]),
    ]);
    private readonly search = el("input", "pn-search", { type: "search", maxlength: 24, autocomplete: "off", spellcheck: "false", enterkeyhint: "done" });
    private readonly list = el("div", "pn-scroll pn-bag");
    private readonly empty = el("p", "pn-empty ol-thin");
    private readonly stackedGrid = el("div", "pn-grid");
    private readonly raritySections = new Map<Rarity, { head: HTMLElement; grid: HTMLElement }>();
    private readonly unstackedCells = new Map<string, HTMLElement>();
    private readonly stackedCells = new Map<WeaponId, { rarity: Rarity; el: HTMLElement }>();
    private stacked = false;
    private lastStacked: boolean | null = null;
    private account!: Account;
    /** From the highest rarity down. */
    private barrels: BarrelStack[] = [];
    private drawn = "";
    private tipMetaSig = "";

    public constructor(host: PanelHost) {
        super("bag", host, "inventory.title");
        try { this.stacked = window.localStorage.getItem(STACKED) === "1"; } catch {}
        setPlaceholder(this.search, "");
        this.search.setAttribute("aria-label", t("bag.search"));
        this.stack.setAttribute("role", "checkbox");
        this.search.addEventListener("input", () => this.draw());
        // While the field has the keyboard, the game does not
        this.search.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) this.search.blur(); });
        this.body.append(el("div", "pn-tools", {}, [this.stack, createSearchField(this.search)]), this.list);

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
            } else if (!this.stacked) {
                this.tip.hide();
                host.openHangar(kind, rarity);
            }
        });
    }

    private what(cell: HTMLElement): { kind: WeaponId; rarity: Rarity } {
        return { kind: cell.dataset.stack as WeaponId, rarity: Number(cell.dataset.rarity) as Rarity };
    }

    private contentMetaSig(cell: HTMLElement): string {
        const { kind, rarity } = this.what(cell);
        const mounted = neededBarrels(this.account, kind, rarity);
        const each = this.stacked
            ? this.barrels
                  .filter((b) => b.kind === kind)
                  .sort((a, b) => b.rarity - a.rarity)
                  .map((b) => `${b.rarity}:${b.count}`)
                  .join(",")
            : "";
        return `${this.stacked ? 1 : 0}|${kind}|${rarity}|${mounted}|${each}`;
    }

    private content(cell: HTMLElement): HTMLElement[] {
        this.tipMetaSig = this.contentMetaSig(cell);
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

    private getUnstackedCell(kind: WeaponId, rarity: Rarity, count: number): HTMLElement {
        const key = `${kind}:${rarity}`;
        let cell = this.unstackedCells.get(key);
        if (!cell) {
            cell = createBarrelCell({ kind, rarity, count, named: true, pressable: true });
            this.unstackedCells.set(key, cell);
        } else {
            setCellCount(cell, count);
        }
        return cell;
    }

    private getStackedCell(kind: WeaponId, rarity: Rarity, count: number): HTMLElement {
        const existing = this.stackedCells.get(kind);
        if (existing && existing.rarity === rarity) {
            setCellCount(existing.el, count);
            return existing.el;
        }
        const cell = createBarrelCell({ kind, rarity, count, named: true, pressable: true });
        this.stackedCells.set(kind, { rarity, el: cell });
        return cell;
    }

    private getRaritySection(rarity: Rarity, label: string): { head: HTMLElement; grid: HTMLElement } {
        let sec = this.raritySections.get(rarity);
        if (!sec) {
            sec = { head: sectionHead(label, headColor(rarity)), grid: el("div", "pn-grid") };
            this.raritySections.set(rarity, sec);
        } else if (sec.head.textContent !== label) {
            sec.head.textContent = label;
        }
        return sec;
    }

    private draw(): void {
        const { stacked } = this;
        const wanted = this.search.value.trim().toLowerCase();
        const shown = this.barrels.filter((b) => matches(b.kind, wanted));
        const key = JSON.stringify([stacked, shown.map((b) => [b.kind, b.rarity, b.count])]);
        this.stack.setAttribute("aria-checked", String(stacked));
        if (key === this.drawn) return;
        const modeChanged = this.lastStacked !== null && this.lastStacked !== stacked;
        this.drawn = key;
        this.lastStacked = stacked;

        const desiredListNodes: Node[] = [];
        if (stacked) {
            // Sorted by rarity, so the first of a kind is the best
            const best = WEAPONS.flatMap(({ id }) => {
                const own = shown.filter((b) => b.kind === id);
                return own.length ? [{ ...own[0], count: own.reduce((sum, b) => sum + b.count, 0) }] : [];
            });
            const desiredCells = best.map(({ kind, rarity, count }) => this.getStackedCell(kind, rarity, count));
            syncChildren(this.stackedGrid, desiredCells);
            if (desiredCells.length > 0) desiredListNodes.push(this.stackedGrid);
        } else {
            for (let r = RARITIES.length - 1; r >= 0; r--) {
                const { id, name } = RARITIES[r];
                const own = shown.filter((b) => b.rarity === id);
                if (!own.length) continue;
                const sec = this.getRaritySection(id, localizeText(name));
                const desiredCells = own.map(({ kind, rarity, count }) => this.getUnstackedCell(kind, rarity, count));
                syncChildren(sec.grid, desiredCells);
                desiredListNodes.push(sec.head, sec.grid);
            }
        }
        setText(this.empty, t(this.barrels.length ? "bag.noMatch" : "inventory.noBarrels"));
        setShown(this.empty, !shown.length);
        desiredListNodes.push(this.empty);
        syncChildren(this.list, desiredListNodes);

        // Keep an active or Alt/right-click-locked tooltip intact as long as its cell remains in the Bag!
        if (this.tip.isVisible()) {
            const anchor = this.tip.getAnchor();
            if (modeChanged || !(anchor instanceof HTMLElement) || !this.list.contains(anchor)) {
                this.tip.hide();
            } else {
                const nextSig = this.contentMetaSig(anchor);
                if (nextSig !== this.tipMetaSig) {
                    const content = this.content(anchor);
                    if (isTouch()) {
                        const { kind, rarity } = this.what(anchor);
                        content.push(button("ab ab-blue pn-tip-go", () => this.host.openHangar(kind, rarity), [t("bag.toHangar")]));
                    }
                    this.tip.refreshContent(content);
                }
            }
        }
    }
}
