import { RARITIES, WEAPONS, WEAPON_BY_ID, etchedLookCode, type EtchQuality, type Rarity, type WeaponId } from "../../../../shared/src";
import type { Account, BarrelStack, OwnedEtchedBarrel, WeaponInstance } from "../../../../shared/src/account";
import { matchesElementSearch } from "../../elements/ui";
import { localizeText, t } from "../../i18n";
import { ETCH_QUALITY_ROMAN, etchQualityLabel, reloadMultiplierForTalents, sortEtchedBarrels, usedEtchedIds } from "../../program/helpers";
import { el, isTouch, setShown, setText } from "../arena/dom";
import { SILHOUETTES } from "../arena/icons";
import { createBarrelCell, rarityTextColor, setCellCount } from "../components/barrelCell";
import { updateCellLabelText } from "../components/cellLabel";
import { button, icon, setPlaceholder } from "../home/parts";
import { barrelTip, neededBarrels, tipStat, tipStats } from "./barrelTip";
import { etchedBarrelTip } from "./circuitTip";
import { Panel, createSearchField, type PanelHost } from "./frame";

const STACKED = "coretank:bagStacked";
const ORDER = new Map(WEAPONS.map(({ id }, i) => [id, i]));

type BagStack = Pick<BarrelStack, "kind" | "rarity" | "count"> & { instances?: WeaponInstance[] };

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

const ETCH_PENDING_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="#fff" d="M10.4 4.5h3.2v9.5h-3.2Zm0 12h3.2v3.2h-3.2Z"/></svg>';

export interface EtchedCellStatus {
    readonly pending: boolean;
    readonly inUse: boolean;
    readonly locked: boolean;
}

/** Top-left 16px circular status badge on a programmable barrel cell (priority: pending > inUse > locked). */
export function syncEtchedCellBadge(cell: HTMLElement, status: EtchedCellStatus): void {
    const kind = status.pending ? "pending" : status.inUse ? "use" : status.locked ? "lock" : "";
    const existing = cell.querySelector<HTMLElement>(".ct-etched-badge");
    if (!kind) {
        existing?.remove();
        return;
    }
    if (existing && existing.dataset.status === kind) return;
    const svg = kind === "pending" ? ETCH_PENDING_SVG : kind === "use" ? SILHOUETTES.check : SILHOUETTES.lock;
    const badge = existing ?? el("span", "ct-etched-badge", { "aria-hidden": "true" });
    badge.dataset.status = kind;
    badge.className = `ct-etched-badge is-${kind}`;
    badge.innerHTML = svg;
    if (!existing) cell.append(badge);
}

/** Sets an etched barrel cell's bottom label via the unified fitter (`Mana Ⅰ` / `玛娜 Ⅰ`, single-line with NBSP). */
export function setEtchedCellLabel(cell: HTMLElement, quality: EtchQuality): void {
    cell.setAttribute("aria-label", etchQualityLabel(quality));
    updateCellLabelText(cell, () => `${t("etch.title")}\u00a0${ETCH_QUALITY_ROMAN[quality]}`);
}

/** Appends all active status lines (pending reforge / locked / optional block reason) to an etchedBarrelTip node list. */
export function appendEtchedStatusTips(
    nodes: HTMLElement[],
    status: EtchedCellStatus & { readonly blockReason?: string },
): HTMLElement[] {
    const stats = tipStats(nodes);
    if (status.pending) stats.append(tipStat(t("etch.pendingBadge"), "", "#ffe869"));
    if (status.locked) stats.append(tipStat(t("etch.locked"), "", "#c9d3e0"));
    if (status.blockReason) stats.append(tipStat(status.blockReason, "", "#ffe869"));
    return nodes;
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
    private readonly etchedHead = sectionHead(localizeText(WEAPON_BY_ID.etched.name));
    private readonly etchedGrid = el("div", "pn-grid");
    private readonly etchedCells = new Map<string, { code: number; el: HTMLElement }>();
    private etched: OwnedEtchedBarrel[] = [];
    private readonly raritySections = new Map<Rarity, { head: HTMLElement; grid: HTMLElement }>();
    private readonly unstackedCells = new Map<string, HTMLElement>();
    private readonly instanceCells = new Map<string, { wear: number; el: HTMLElement }>();
    private readonly instances = new Map<string, WeaponInstance>();
    private readonly stackedCells = new Map<WeaponId, { rarity: Rarity; el: HTMLElement }>();
    private stacked = false;
    private lastStacked: boolean | null = null;
    private account!: Account;
    /** From the highest rarity down. */
    private barrels: BagStack[] = [];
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
            if (isTouch()) {
                const content = this.content(cell);
                content.push(this.action(cell));
                this.tip.show(cell, content, { pin: true });
            } else if (cell.dataset.etchedId || !this.stacked) {
                this.openBarrel(cell);
            }
        });
    }

    private openBarrel(cell: HTMLElement): void {
        this.tip.hide();
        const id = cell.dataset.etchedId;
        if (id && this.host.openProgramEditor) return this.host.openProgramEditor(id);
        const { kind, rarity } = this.what(cell);
        this.host.openHangar(kind, rarity, id);
    }

    private action(cell: HTMLElement): HTMLElement {
        const edit = cell.dataset.etchedId && this.host.openProgramEditor;
        return button("ab ab-gray pn-tip-go", () => this.openBarrel(cell), [t(edit ? "etch.editProgram" : "bag.toHangar")]);
    }

    private what(cell: HTMLElement): { kind: WeaponId; rarity: Rarity; inst: WeaponInstance | undefined } {
        const { stack, rarity, instanceId } = cell.dataset;
        const inst = instanceId ? this.instances.get(instanceId) : undefined;
        return { kind: stack as WeaponId, rarity: Number(rarity) as Rarity, inst };
    }

    private mounted(kind: WeaponId, rarity: Rarity, inst?: WeaponInstance): number {
        if (!inst) return neededBarrels(this.account, kind, rarity);
        return Number(this.account.loadouts.some(({ weapons }) => weapons.some((w) => w.instanceId === inst.id)));
    }

    private contentMetaSig(cell: HTMLElement): string {
        if (cell.dataset.etchedId) {
            const barrel = this.etched.find(b => b.id === cell.dataset.etchedId);
            return JSON.stringify([barrel, usedEtchedIds(this.account).has(cell.dataset.etchedId), this.account.activeLoadout]);
        }
        const { kind, rarity, inst } = this.what(cell);
        const mounted = this.mounted(kind, rarity, inst);
        const each = this.stacked ? this.barrels.filter((b) => b.kind === kind).map((b) => [b.rarity, b.count]) : null;
        return JSON.stringify([kind, rarity, mounted, each, inst && [inst.id, inst.wear, inst.statTrak, inst.kills]]);
    }

    private content(cell: HTMLElement, sig = this.contentMetaSig(cell)): HTMLElement[] {
        this.tipMetaSig = sig;
        if (cell.dataset.etchedId) {
            const barrel = this.etched.find(b => b.id === cell.dataset.etchedId)!;
            const active = this.account.loadouts.find(l => l.id === this.account.activeLoadout);
            const talents = active?.talents ?? this.account.cores.find(c => c.id === active?.unit)?.talents;
            const inUse = usedEtchedIds(this.account).has(barrel.id);
            const nodes = etchedBarrelTip(barrel, reloadMultiplierForTalents(talents), { mounted: inUse });
            return appendEtchedStatusTips(nodes, {
                pending: Boolean(barrel.pendingStats?.length),
                inUse,
                locked: barrel.locked,
            });
        }
        const { kind, rarity, inst } = this.what(cell);
        const nodes = barrelTip(kind, rarity, inst);
        const mounted = this.mounted(kind, rarity, inst);
        if (mounted) tipStats(nodes).append(tipStat(t("bag.mounted"), `×${mounted}`, "#8fd8ff"));
        if (this.stacked) {
            const each = this.barrels.filter((b) => b.kind === kind);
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
        this.etched = sortEtchedBarrels(account.etched ?? [], "qualityDesc");
        const ownedIds = new Set(this.etched.map(b => b.id));
        for (const id of this.etchedCells.keys()) if (!ownedIds.has(id)) this.etchedCells.delete(id);
        this.instances.clear();
        const groups = new Map<string, WeaponInstance[]>();
        for (const inst of account.weaponInstances ?? []) {
            this.instances.set(inst.id, inst);
            const key = `${inst.kind}:${inst.rarity}`;
            const group = groups.get(key);
            if (group) group.push(inst);
            else groups.set(key, [inst]);
        }
        for (const [id, cell] of this.instanceCells) {
            if (this.instances.get(id)?.wear === cell.wear) continue;
            cell.el.remove();
            this.instanceCells.delete(id);
        }

        // Keep one total per kind and rarity for stacked cells and their tooltip breakdown.
        this.barrels = account.barrels.filter((b) => b.count > 0);
        for (const instances of groups.values()) {
            instances.sort((a, b) => a.wear - b.wear);
            const { kind, rarity } = instances[0];
            this.barrels.push({ kind, rarity, count: instances.length, instances });
        }
        this.barrels.sort((a, b) =>
            b.rarity - a.rarity || Number(!!b.instances) - Number(!!a.instances) || (ORDER.get(a.kind) ?? WEAPONS.length) - (ORDER.get(b.kind) ?? WEAPONS.length)
        );
        this.draw();
    }

    public override captureState(): { search: string; scrollTop: number; stacked: boolean } {
        return {
            search: this.search.value,
            scrollTop: this.list.scrollTop,
            stacked: this.stacked,
        };
    }

    public override restoreState(raw: unknown): void {
        if (!raw || typeof raw !== "object") return;
        const snap = raw as { search?: unknown; scrollTop?: unknown; stacked?: unknown };
        if (typeof snap.stacked === "boolean" && snap.stacked !== this.stacked) {
            this.stacked = snap.stacked;
        }
        if (typeof snap.search === "string") {
            this.search.value = snap.search;
        }
        this.draw();
        if (typeof snap.scrollTop === "number" && snap.scrollTop > 0) {
            const top = snap.scrollTop;
            this.list.scrollTop = top;
            queueMicrotask(() => { this.list.scrollTop = top; });
        }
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

    private getEtchedCell(barrel: OwnedEtchedBarrel, inUse: boolean): HTMLElement {
        const code = etchedLookCode(barrel), existing = this.etchedCells.get(barrel.id);
        let cell: HTMLElement;
        if (existing?.code === code) {
            cell = existing.el;
        } else {
            cell = createBarrelCell({ kind: "etched", rarity: 0, etched: barrel, named: true, pressable: true });
            cell.dataset.etchedId = barrel.id;
            setEtchedCellLabel(cell, barrel.quality);
            this.etchedCells.set(barrel.id, { code, el: cell });
        }
        syncEtchedCellBadge(cell, {
            pending: Boolean(barrel.pendingStats?.length),
            inUse,
            locked: barrel.locked,
        });
        return cell;
    }

    private getInstanceCell({ id, kind, rarity, wear }: WeaponInstance): HTMLElement {
        const existing = this.instanceCells.get(id);
        if (existing) return existing.el;
        const cell = createBarrelCell({ kind, rarity, named: true, pressable: true, wear });
        cell.dataset.instanceId = id;
        this.instanceCells.set(id, { wear, el: cell });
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
        const etched = this.etched.filter(b => matches("etched", wanted) || etchQualityLabel(b.quality).toLowerCase().includes(wanted) ||
            b.program.some(entry => "barrel" in entry && matches(entry.barrel, wanted)));
        const cells = shown.map(({ kind, rarity, count, instances }) => !stacked && instances
            ? [kind, rarity, instances.map(({ id, wear }) => [id, wear])]
            : [kind, rarity, count]);
        const usedEtched = usedEtchedIds(this.account);
        const anchor = this.tip.isVisible() ? this.tip.getAnchor() : null;
        // StatTrak and mounted changes affect the open tooltip without moving any cells.
        const key = {
            grid: JSON.stringify([stacked, this.barrels.length + this.etched.length > 0, cells, etched.map(b => [b.id, etchedLookCode(b), b.locked, usedEtched.has(b.id), Boolean(b.pendingStats?.length)])]),
            tip: anchor instanceof HTMLElement ? this.contentMetaSig(anchor) : "",
        };
        this.stack.setAttribute("aria-checked", String(stacked));
        const modeChanged = this.lastStacked !== null && this.lastStacked !== stacked;
        if (key.grid !== this.drawn) {
            this.drawn = key.grid;
            this.lastStacked = stacked;
            this.drawGrid(shown, etched, usedEtched);
        }

        // Keep a hovered or pinned tooltip as long as its cell remains in the bag.
        if (!anchor) return;
        if (modeChanged || !(anchor instanceof HTMLElement) || !this.list.contains(anchor)) {
            this.tip.hide();
        } else if (key.tip !== this.tipMetaSig) {
            const content = this.content(anchor, key.tip);
            if (isTouch()) content.push(this.action(anchor));
            this.tip.refreshContent(content);
        }
    }

    private drawGrid(shown: readonly BagStack[], etched: readonly OwnedEtchedBarrel[], usedEtched: ReadonlySet<string>): void {
        const desiredListNodes: Node[] = [];
        // Each program has its own stats and contents, even at the same quality.
        if (etched.length) {
            syncChildren(this.etchedGrid, etched.map(b => this.getEtchedCell(b, usedEtched.has(b.id))));
            desiredListNodes.push(this.etchedHead, this.etchedGrid);
        }
        if (this.stacked) {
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
                const desiredCells = own.flatMap(({ kind, rarity, count, instances }) => instances
                    ? instances.map((inst) => this.getInstanceCell(inst))
                    : [this.getUnstackedCell(kind, rarity, count)]);
                syncChildren(sec.grid, desiredCells);
                desiredListNodes.push(sec.head, sec.grid);
            }
        }
        setText(this.empty, t(this.barrels.length || this.etched.length ? "bag.noMatch" : "inventory.noBarrels"));
        setShown(this.empty, !shown.length && !etched.length);
        desiredListNodes.push(this.empty);
        syncChildren(this.list, desiredListNodes);
    }
}
