import { CORE_BY_ID, RARITIES, computeTankStats, type CoreId, type LoadoutWeapon, type TankComputedStats } from "../../../../shared/src";
import {
    DASH_NODES,
    TALENT_LINES,
    OVERLOAD_NODES,
    talentCost,
    talentDependants,
    talentEffects,
    talentDescription,
    talentPath,
    talentPointsAtLevel,
    talentTreeFor,
    talentTreeNode,
    type TalentLineId,
    type TalentTreeNode,
} from "../../../../shared/src/catalog/talentTree";
import { localizeText, t } from "../../i18n";
import { combatMode } from "../../combat";
import { el, noFocus, setStyle, setText, toggleClass } from "../arena/dom";
import { TankCanvas } from "../arena/tankCanvas";
import { getUiRenderContext } from "./renderContext";
import { talentLineIcon, talentNodeIcon } from "./talentIcons";

const HOLD_MS = 420;
const ASK_MS = 3000;
const NOTICE_MS = 3000;
/** One node of a longer purchase after the other, the whole of it in under half a second. */
const STEP_MS = 45;
const STEPS_MS = 400;

export interface TalentTreeState {
    readonly core: CoreId;
    readonly level: number;
    readonly owned: readonly string[];
    /** They count for ramming, movement and the health that Overload locks. */
    readonly weapons: readonly LoadoutWeapon[];
}

/** The tree only draws the state it is given; the owner answers a call with the next `update`. */
export interface TalentTreeActions {
    /** Nodes to buy, in this order; the points are there. */
    readonly buy: (ids: string[]) => void;
    /** The node held and every owned node that depends on it. */
    readonly remove: (ids: string[]) => void;
    readonly reset: () => void;
    /** Why nothing can be given back right now, or null. Asked when the player tries, not before. */
    readonly refusal?: () => string | null;
    readonly close?: () => void;
}

interface NodeView {
    readonly def: TalentTreeNode;
    readonly root: HTMLButtonElement;
    readonly cost: HTMLElement;
    /** The bar from the node it requires. */
    readonly bar: Element | null;
}

/** Under the pointer, the finger or the keyboard: a node or a line's head. */
type Column = TalentLineId | "overload" | "dash";
type Target = { readonly node: string } | { readonly line: Column } | null;

/** Side nodes of the Dash line sit at the same row as the main node they require. */
export function isDashSideNode(def: TalentTreeNode): boolean {
    return def.kind === "dash" && def.requires.length > 0 && talentTreeNode(def.requires[0])?.level === def.level;
}

export function dashColumnLayout(): readonly { readonly def: TalentTreeNode; readonly side: boolean }[] {
    return DASH_NODES.map((def) => ({ def, side: isDashSideNode(def) }));
}

export function dashChargeTotal(owned: readonly string[]): string {
    const { rules } = talentEffects(owned);
    return rules.dash ? `×${rules.twin?.charges ?? 1}` : "";
}

// White silhouettes need a darker face than these rarities have
const FACES: Readonly<Record<number, string>> = { 0: "#66d156", 1: "#f0c43a", 5: "#1bbfc6", 7: "#20cc83" };
const faceOf = (node: TalentTreeNode): string => FACES[node.rarity] ?? RARITIES[node.rarity].color;

/** The tank with these talents, in the order of the lines that raise the values. */
const STATS: readonly (readonly [Parameters<typeof t>[0], (tank: TankComputedStats) => string])[] = [
    ["tree.statHealth", (tank) => String(Math.round(tank.maxHealth))],
    ["tree.statDefense", (tank) => String(Math.round(tank.baseDefensePoints))],
    ["tree.statRegen", (tank) => tank.regenPerSec.toFixed(tank.regenPerSec < 10 ? 2 : 1)],
    ["tree.statRamming", (tank) => String(Math.round(tank.bodyDamage))],
    ["tree.statSpeed", (tank) => String(Math.round(tank.maxSpeedPerSec))],
];

const points = (n: number): string => (n === 1 ? t("tree.costOne") : t("tree.cost", { n }));

const icon = (html: string): HTMLElement => {
    const node = el("span", "tt-icon");
    node.innerHTML = html;
    return node;
};

const CLOSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="#fff" stroke-width="4.4" stroke-linecap="round" d="M6 6l12 12M18 6 6 18"/></svg>';

/** Where the core's nodes sit on the ring around its picture, in turns from the top. */
const RING: readonly number[] = [0, -1 / 3, 1 / 3];
const RING_RADIUS = 40;

/**
 * The talent tree (docs/plan/11-talents.md): seven lines with their side nodes and the core's own three. One click buys the
 * next node; holding a far one buys everything up to it, holding an owned one gives it back with what depends on it.
 */
export class TalentTree {
    public readonly root: HTMLElement;
    private readonly nodes = new Map<string, NodeView>();
    private readonly totals = new Map<Column, HTMLElement>();
    private readonly coreNodes = el("div", "tt-core-nodes");
    private readonly picture = new TankCanvas(getUiRenderContext().sprites);

    private readonly free = el("b", "tt-free ol");
    private readonly freeLabel = el("span", "tt-free-label ol-thin");
    private readonly resetButton = this.button("tt-btn tt-reset", () => this.reset());

    private readonly stats = STATS.map(() => ({ name: el("dt", "tt-stat-name"), was: el("span", "tt-was"), now: el("b") }));

    private readonly infoName = el("strong", "tt-info-name ol-thin");
    private readonly infoCost = el("span", "tt-info-cost ol-thin");
    private readonly infoText = el("p", "tt-info-text");
    private readonly infoHint = el("p", "tt-info-hint");
    private readonly info = el("section", "tt-info", { "aria-live": "polite" }, [
        el("header", "", {}, [this.infoName, this.infoCost]), this.infoText, this.infoHint,
    ]);

    private state: TalentTreeState = { core: "tick", level: 1, owned: [], weapons: [] };
    private drawnCore: CoreId | null = null;
    private target: Target = null;
    /** Where the arrow keys are; null until one is used. */
    private cursor: string | null = null;
    private holdTimer = 0;
    private held: string | null = null;
    private askTimer = 0;
    private notice = "";
    private noticeTimer = 0;

    public constructor(private readonly actions: TalentTreeActions) {
        const tree = el("div", "tt-lines");
        for (const { id } of TALENT_LINES) tree.append(this.buildLine(id));
        tree.append(this.buildLine("overload"), this.buildLine("dash"));
        const buttons = el("div", "tt-actions", {}, [this.resetButton]);
        if (actions.close) {
            const close = this.button("tt-btn tt-close", () => actions.close!(), [icon(CLOSE)]);
            buttons.append(close);
        }
        this.root = el("div", "tt", {}, [
            el("header", "tt-head", {}, [this.free, this.freeLabel, buttons]),
            el("dl", "tt-stats", {}, this.stats.map(({ name, was, now }) => el("div", "tt-stat", {}, [name, el("dd", "ol-thin", {}, [was, now])]))),
            tree,
            el("div", "tt-core", {}, [this.picture.el, this.coreNodes]),
            this.info,
        ]);
        this.applyLocale();
    }

    // What the owner calls

    public update(state: TalentTreeState): void {
        const before = this.state;
        const sameCore = this.drawnCore === state.core;
        this.state = { ...state, owned: [...state.owned] };
        if (!sameCore) this.buildCore();
        // Only what is new moves, in the order it was bought
        const fresh = sameCore ? state.owned.filter((id) => !before.owned.includes(id)) : [];
        const step = Math.min(STEP_MS, STEPS_MS / Math.max(1, fresh.length));
        for (const [id, { root }] of this.nodes) {
            const turn = fresh.indexOf(id);
            toggleClass(root, "is-new", turn >= 0);
            setStyle(root, "--wait", `${turn < 0 ? 0 : Math.round(turn * step)}ms`);
        }
        this.render();
    }

    public applyLocale(): void {
        setText(this.freeLabel, t("tree.points"));
        STATS.forEach(([label], i) => setText(this.stats[i].name, t(label)));
        const close = this.root.querySelector<HTMLElement>(".tt-close");
        if (close) {
            close.title = t("tree.close");
            close.setAttribute("aria-label", t("tree.close"));
        }
        this.stopAsking();
        this.render();
    }

    /** Shows a sentence in the information field for a moment, for example why the server refused. */
    public say(text: string): void {
        this.notice = text;
        window.clearTimeout(this.noticeTimer);
        this.noticeTimer = window.setTimeout(() => {
            this.notice = "";
            this.renderInfo();
        }, NOTICE_MS);
        this.renderInfo();
    }

    /** Arrows move, Enter buys (held: fills up or gives back), Escape closes. Returns whether the key was used. */
    public handleKey(e: KeyboardEvent): boolean {
        if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return false;
        if (e.type === "keyup") {
            if (e.key !== "Enter" || this.held === null) return false;
            this.release(true);
            return true;
        }
        if (e.key === "Escape") {
            if (this.actions.close) this.actions.close();
            else return false;
            return true;
        }
        const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        if (direction) {
            this.moveCursor(direction[0], direction[1]);
            return true;
        }
        if (e.key === "Enter" && this.cursor) {
            if (!e.repeat) this.press(this.cursor);
            return true;
        }
        return false;
    }

    // Building

    private button(className: string, run: () => void, children: (Node | string)[] = []): HTMLButtonElement {
        const node = el("button", className, { type: "button" }, children);
        noFocus(node);
        node.addEventListener("click", run);
        return node;
    }

    private buildLine(line: Column): HTMLElement {
        const total = el("span", "tt-total ol-thin");
        const head = el("div", "tt-root", {}, [icon(talentLineIcon(line)), total]);
        const over = (on: boolean) => (e: PointerEvent) => {
            if (e.pointerType === "mouse" || on) this.point(on ? { line } : null);
        };
        head.addEventListener("pointerenter", over(true));
        head.addEventListener("pointerleave", over(false));
        this.totals.set(line, total);
        const cls = line === "overload" ? "tt-line tt-overload" : line === "dash" ? "tt-line tt-dash" : "tt-line";
        const root = el("div", cls, { role: "group" }, [head]);
        const nodes =
            line === "overload"
                ? OVERLOAD_NODES
                : line === "dash"
                  ? DASH_NODES
                  : talentTreeFor("tick").filter((node) => node.line === line);
        for (const node of nodes) root.append(this.buildNode(node));
        return root;
    }

    private buildNode(def: TalentTreeNode): HTMLElement {
        const dashSide = isDashSideNode(def);
        const cost = el("span", "tt-cost ol-thin", {}, [String(def.cost)]);
        const root = el("button", `tt-node is-${def.kind}${dashSide ? " is-side" : ""}`, { type: "button", tabindex: -1, "data-node": def.id }, [
            el("span", "tt-hold"), icon(talentNodeIcon(def)), cost,
        ]);
        noFocus(root);
        root.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") this.point({ node: def.id }); });
        root.addEventListener("pointerleave", (e) => {
            if (e.pointerType === "mouse") this.point(null);
            this.release(false);
        });
        root.addEventListener("pointerdown", (e) => {
            if (e.button !== 0) return;
            // Without this a finger keeps the pointer captured and never leaves the node
            if (root.hasPointerCapture(e.pointerId)) root.releasePointerCapture(e.pointerId);
            this.moveTo(null);
            this.point({ node: def.id });
            this.press(def.id);
        });
        root.addEventListener("pointerup", () => this.release(true));
        root.addEventListener("pointercancel", () => this.release(false));
        root.addEventListener("contextmenu", (e) => e.preventDefault());
        // A screen reader clicks without a pointer
        root.addEventListener("click", (e) => { if (e.detail === 0) this.tap(def.id); });

        const bar = def.kind !== "core" && def.requires.length ? el("i", "tt-bar", {}, [el("b")]) : null;
        this.nodes.set(def.id, { def, root, cost, bar });
        const cellKind = def.kind === "overload" ? "line" : def.kind === "dash" ? (dashSide ? "side" : "line") : def.kind;
        const cell = el("div", `tt-cell is-${cellKind}`, {}, bar ? [bar, root] : [root]);
        cell.style.setProperty("--at", String(def.level));
        cell.style.setProperty("--rarity", faceOf(def));
        return cell;
    }

    private buildCore(): void {
        const { core } = this.state;
        for (const [id, { def }] of this.nodes) if (def.kind === "core") this.nodes.delete(id);
        const defs = talentTreeFor(core).filter((node) => node.kind === "core");
        const arcs = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        arcs.setAttribute("class", "tt-ring");
        arcs.setAttribute("viewBox", "-52 -52 104 104");
        arcs.setAttribute("aria-hidden", "true");
        const arc = (turn: number, className: string, color: string): Element => {
            const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
            const a = turn * Math.PI * 2;
            path.setAttribute("d", `M0 ${-RING_RADIUS}A${RING_RADIUS} ${RING_RADIUS} 0 0 ${turn > 0 ? 1 : 0} ${(Math.sin(a) * RING_RADIUS).toFixed(2)} ${(-Math.cos(a) * RING_RADIUS).toFixed(2)}`);
            path.setAttribute("pathLength", "1");
            path.setAttribute("class", className);
            if (color) path.style.stroke = color;
            arcs.append(path);
            return path;
        };
        const cells = defs.map((def, i) => {
            const cell = this.buildNode(def);
            const a = RING[i] * Math.PI * 2;
            cell.style.setProperty("--x", Math.sin(a).toFixed(4));
            cell.style.setProperty("--y", (-Math.cos(a)).toFixed(4));
            if (i === 0) return cell;
            arc(RING[i], "tt-arc", "");
            this.nodes.set(def.id, { ...this.nodes.get(def.id)!, bar: arc(RING[i], "tt-arc is-fill", faceOf(def)) });
            return cell;
        });
        this.coreNodes.replaceChildren(arcs, ...cells);
        const { palette } = getUiRenderContext();
        const build = { buildId: -9100 - Object.keys(CORE_BY_ID).indexOf(core), core, weapons: [] };
        this.picture.draw(build, palette, 72, Math.min(2, window.devicePixelRatio || 1), 0.62, 0, 0.5, true);
        this.drawnCore = core;
        this.cursor = null;
        this.target = null;
    }

    // Drawing

    private freePoints(): number {
        return talentPointsAtLevel(this.state.level) - talentCost(this.state.owned);
    }

    private render(): void {
        const { owned } = this.state;
        const free = this.freePoints();
        const has = new Set(owned);
        for (const [id, { def, root, bar }] of this.nodes) {
            const isOwned = has.has(id);
            const next = !isOwned && def.requires.every((r) => has.has(r));
            const ready = next && def.cost <= free;
            toggleClass(root, "is-owned", isOwned);
            toggleClass(root, "is-ready", ready);
            if (bar) bar.classList.toggle("is-full", isOwned);
            root.setAttribute("aria-pressed", String(isOwned));
            const state = t(isOwned ? "tree.owned" : ready ? "tree.ready" : "tree.locked");
            const desc = talentDescription(def, CORE_BY_ID[this.state.core], this.state.level, combatMode);
            root.setAttribute("aria-label", [localizeText(def.name), localizeText(desc), points(def.cost), state].join(" · "));
        }
        const { lines: levels, rules } = talentEffects(owned);
        for (const { id, gain } of TALENT_LINES) setText(this.totals.get(id)!, levels[id] ? gain(levels[id]) : "");
        setText(this.totals.get("overload")!, rules.overload ? `+${rules.overload.extra}%` : "");
        setText(this.totals.get("dash")!, dashChargeTotal(owned));
        setText(this.free, String(free));
        toggleClass(this.resetButton, "is-idle", owned.length === 0);
        if (!this.askTimer) setText(this.resetButton, t("tree.reset"));
        this.renderPreview();
        this.renderInfo();
    }

    /** Marks what the target would buy; `lose` marks what holding an owned node gives back. */
    private renderPreview(): void {
        const { target } = this;
        const { owned } = this.state;
        let path: string[] = [];
        let lose: string[] = [];
        if (target && "node" in target) {
            if (!owned.includes(target.node)) path = talentPath(owned, target.node);
            else if (this.held === target.node) lose = talentDependants(owned, target.node);
        }
        const short = talentCost(path) > this.freePoints();
        for (const [id, { root }] of this.nodes) {
            const on = path.includes(id);
            toggleClass(root, "is-path", on && !short);
            toggleClass(root, "is-short", on && short);
            toggleClass(root, "is-lost", lose.includes(id));
            toggleClass(root, "is-cursor", id === this.cursor);
        }
        this.renderStats(path.length ? [...owned, ...path] : owned.filter((id) => !lose.includes(id)));
    }

    /** The values now, and what they become with the talents `next`. */
    private renderStats(next: readonly string[]): void {
        const { core, level, owned, weapons } = this.state;
        const [before, after] = [owned, next].map((talents) => computeTankStats(core, weapons, talents, level, combatMode));
        STATS.forEach(([, read], i) => {
            const { was, now } = this.stats[i], from = read(before), to = read(after);
            setText(was, from === to ? "" : `${from} → `);
            setText(now, to);
            toggleClass(now, "is-up", Number(to) > Number(from));
            toggleClass(now, "is-down", Number(to) < Number(from));
        });
    }

    private renderInfo(): void {
        const { target, notice } = this;
        const { owned } = this.state;
        const free = this.freePoints();
        let name = "", cost = "", text = "", hint = "";
        if (target && "line" in target && target.line === "overload") {
            const rank = [...OVERLOAD_NODES].reverse().find(n => n.id !== "edgerunner" && owned.includes(n.id));
            name = rank ? localizeText(rank.name) : t("tree.overload");
            text = rank ? localizeText(rank.description) : t("tree.lineNone");
        } else if (target && "line" in target && target.line === "dash") {
            const { rules } = talentEffects(owned);
            name = t("tree.dash");
            if (rules.dash) {
                const count = rules.twin?.charges ?? 1;
                text = count === 1
                    ? t("tree.dashSummaryOne", { sec: rules.dash.cooldown })
                    : t("tree.dashSummary", { count, sec: rules.dash.cooldown });
            } else {
                text = t("tree.lineNone");
            }
        } else if (target && "line" in target) {
            const line = TALENT_LINES.find(({ id }) => id === target.line)!;
            const n = talentEffects(owned).lines[line.id];
            name = n ? t("tree.lineLevel", { name: localizeText(line.name), n }) : localizeText(line.name);
            const gain = line.gain(n);
            text = n ? `${localizeText(line.label)} ${gain}` : t("tree.lineNone");
        } else if (target) {
            const node = talentTreeNode(target.node)!;
            name = localizeText(node.name);
            text = localizeText(talentDescription(node, CORE_BY_ID[this.state.core], this.state.level, combatMode));
            cost = points(node.cost);
            if (owned.includes(node.id)) {
                const back = talentDependants(owned, node.id);
                const paid = points(talentCost(back));
                hint = back.length > 1 ? t("tree.backMore", { n: back.length - 1, cost: paid }) : t("tree.back", { cost: paid });
            } else {
                const path = talentPath(owned, node.id);
                const total = talentCost(path);
                const short = points(total - free);
                if (total > free) hint = path.length > 1 ? t("tree.short", { cost: points(total), short }) : t("tree.shortOne", { short });
                else if (path.length > 1) hint = t("tree.path", { cost: points(total) });
            }
        } else text = t(free > 0 ? "tree.hint" : owned.length ? "tree.hintBack" : "tree.hintNoPoints");
        if (notice) hint = notice;
        setText(this.infoName, name);
        setText(this.infoCost, cost);
        setText(this.infoText, text);
        setText(this.infoHint, hint);
        toggleClass(this.info, "is-empty", target === null && !notice);
        toggleClass(this.info, "is-edge", !!target && "node" in target && target.node === "edgerunner");
        toggleClass(this.infoHint, "is-notice", notice !== "");
    }

    private point(target: Target): void {
        this.target = target ?? (this.cursor ? { node: this.cursor } : null);
        this.renderPreview();
        this.renderInfo();
    }

    // Clicks and holds, the same for pointer and Enter

    private press(id: string): void {
        this.release(false);
        this.held = id;
        this.clearNotice();
        const { owned } = this.state;
        const root = this.nodes.get(id)!.root;
        // Only where holding does something else than a click
        const path = talentPath(owned, id);
        if (owned.includes(id) || (path.length > 1 && talentCost(path) <= this.freePoints())) {
            root.classList.add("is-held");
            this.holdTimer = window.setTimeout(() => {
                this.release(false);
                this.hold(id);
            }, HOLD_MS);
        }
        this.renderPreview();
    }

    private release(tapped: boolean): void {
        const id = this.held;
        if (id === null) return;
        this.held = null;
        window.clearTimeout(this.holdTimer);
        this.nodes.get(id)?.root.classList.remove("is-held");
        if (tapped) this.tap(id);
        this.renderPreview();
    }

    private tap(id: string): void {
        const { owned } = this.state;
        const { def } = this.nodes.get(id)!;
        if (!owned.includes(id) && def.requires.every((r) => owned.includes(r)) && def.cost <= this.freePoints()) this.actions.buy([id]);
    }

    private hold(id: string): void {
        const { owned } = this.state;
        if (!owned.includes(id)) return this.actions.buy(talentPath(owned, id));
        const refusal = this.actions.refusal?.() ?? null;
        if (refusal) this.say(refusal);
        else this.actions.remove(talentDependants(owned, id));
    }

    private reset(): void {
        if (!this.state.owned.length) return;
        const refusal = this.actions.refusal?.() ?? null;
        if (refusal) return this.say(refusal);
        if (this.askTimer) {
            this.stopAsking();
            this.actions.reset();
            return;
        }
        this.askTimer = window.setTimeout(() => this.stopAsking(), ASK_MS);
        this.resetButton.classList.add("is-asking");
        setText(this.resetButton, t("tree.resetConfirm"));
    }

    private stopAsking(): void {
        window.clearTimeout(this.askTimer);
        this.askTimer = 0;
        this.resetButton.classList.remove("is-asking");
        setText(this.resetButton, t("tree.reset"));
    }

    private clearNotice(): void {
        window.clearTimeout(this.noticeTimer);
        this.notice = "";
    }

    // Keyboard

    private moveTo(id: string | null): void {
        this.cursor = id;
        for (const [other, { root }] of this.nodes) root.tabIndex = other === id ? 0 : -1;
        // Follow with the real focus only where it already is in the tree: in a match the game keeps it
        if (id && this.root.contains(document.activeElement)) this.nodes.get(id)!.root.focus();
        if (id) this.nodes.get(id)!.root.scrollIntoView({ block: "nearest", inline: "nearest" });
    }

    /** The nearest node in that direction on screen, so it works for columns, rows and the ring alike. */
    private moveCursor(dx: number, dy: number): void {
        const middle = (id: string) => {
            const { left, top, width, height } = this.nodes.get(id)!.root.getBoundingClientRect();
            return [left + width / 2, top + height / 2];
        };
        if (this.cursor) {
            const [x, y] = middle(this.cursor);
            let best = "", least = Infinity;
            for (const id of this.nodes.keys()) {
                const [ox, oy] = middle(id);
                const ahead = (ox - x) * dx + (oy - y) * dy;
                const aside = Math.abs((ox - x) * dy) + Math.abs((oy - y) * dx);
                const far = ahead + aside * 2.5;
                if (ahead > 4 && far < least) { best = id; least = far; }
            }
            if (best) this.moveTo(best);
        } else {
            const ready = [...this.nodes.values()].find(({ root }) => root.classList.contains("is-ready"));
            this.moveTo(ready?.def.id ?? "reload.1");
        }
        this.clearNotice();
        this.point({ node: this.cursor! });
    }
}
