import {
    CORE_BY_ID,
    DamageMeterRowKind,
    RARITIES,
    WEAPON_BY_ID,
    type CoreId,
    type DamageMeterRow,
    type DamageMeterSnapshot,
    type Rarity,
    type WeaponId,
} from "../../../shared/src";
import type { Reaction } from "../../../shared/src/catalog/affinities";
import { reactionColor, reactionTextColor } from "../elements/icons";
import { reactionName } from "../elements/text";
import { formatCombat, getCatalogLocale, localizeText, t } from "../i18n";
import type { DiepNetClient } from "../net/client";
import type { WorldState } from "../protocol/state";
import { closeButton, el, noFocus, setStyle, setText, toggleClass } from "../ui/arena/dom";
import { rarityTextColor } from "../ui/components/barrelCell";

const COLLAPSE_KEY = "coretank:dm_collapsed";
const RESORT_MS = 1000;
const C_WEP = "#4db8e8";
const C_SKL = "#6cd47e";
const C_OTH = "#9aa8b8";

const fmtVal = (v: number): string => (!Number.isFinite(v) || v <= 0 ? "0" : formatCombat(v, v >= 100 ? 0 : 1));
const fmtPct = (s: number): string => {
    if (!Number.isFinite(s) || s <= 0) return "0%";
    const p = s * 100;
    return p < 0.1 ? "<1%" : p >= 10 ? `${Math.round(p)}%` : `${p.toFixed(1)}%`;
};

function isUtilityOnly(kind: string): boolean {
    const def = WEAPON_BY_ID[kind as WeaponId];
    return Boolean(def && (def.plate || def.intercept || (def.mountType === "body" && def.id !== "spikes")));
}

function readCollapsedPref(): boolean {
    try {
        const raw = typeof window !== "undefined" ? window.localStorage?.getItem(COLLAPSE_KEY) : null;
        if (raw === "1") return true;
        if (raw === "0") return false;
    } catch {}
    return typeof window !== "undefined" && Boolean(
        window.matchMedia?.("(pointer: coarse)").matches || window.innerWidth <= 760 || window.innerHeight <= 520
    );
}

interface WeaponGroup {
    key: string;
    kind: WeaponId;
    rarity: number;
    members: DamageMeterRow[];
    damage: number;
    fired: number;
    hit: number;
    hasHitRate: boolean;
    firstIndex: number;
}

interface SecDom {
    root: HTMLElement;
    title: HTMLElement;
    sub: HTMLElement;
}

interface RowDom {
    root: HTMLElement;
    src: HTMLElement;
    chev: HTMLElement;
    pip: HTMLElement;
    name: HTMLElement;
    count: HTMLElement;
    angle: HTMLElement;
    dmg: HTMLElement;
    dps: HTMLElement;
    pct: HTMLElement;
    hit: HTMLElement;
    barFill: HTMLElement;
    groupKey: string;
    expandable: boolean;
}

/**
 * Shared right-side Damage Meter panel for Expedition training dummies and Sandbox (`ct_meter`).
 * Groups identical `(weapon, rarity)` barrels into expandable rows (`引雷杖 ×5`), shows triggered
 * elemental reactions with catalog names & element colors, keeps overview + headers fixed above
 * the scrollable list, and mutates DOM only on data or user-toggle updates.
 */
export class DamageMeterPanel {
    public readonly root: HTMLElement;

    private readonly miniBtn: HTMLButtonElement;
    private readonly miniDot: HTMLElement;
    private readonly miniText: HTMLElement;
    private readonly headEl: HTMLElement;
    private readonly titleEl: HTMLElement;
    private readonly rarityEl: HTMLElement;
    private readonly elapsedEl: HTMLElement;
    private readonly resetBtn: HTMLButtonElement;
    private readonly collapseBtn: HTMLButtonElement;
    private readonly closeBtn: HTMLButtonElement;
    private readonly overviewEl: HTMLElement;
    private readonly ovValEl: HTMLElement;
    private readonly ovLblEl: HTMLElement;
    private readonly ovWFill: HTMLElement;
    private readonly ovRFill: HTMLElement;
    private readonly ovXFill: HTMLElement;
    private readonly colsEl: HTMLElement;
    private readonly colEls: HTMLElement[];
    private readonly bodyEl: HTMLElement;

    private readonly secPool: SecDom[] = [];
    private readonly rowPool: RowDom[] = [];
    private readonly expandedGroups = new Set<string>();

    private visible = false;
    private collapsed: boolean;
    private isSandbox = false;
    private locallyClosed = false;
    private closedRev = -1;
    private lastRev = -1;
    private uiDirty = false;
    private lastSnap: DamageMeterSnapshot | null = null;
    private lastTotalDmg = 0;

    private lastSortAtMs = -Infinity;
    private weaponOrder: string[] = [];
    private reactionOrder: string[] = [];
    private readonly childOrder = new Map<string, number[]>();

    public constructor(
        private readonly net: Pick<DiepNetClient, "sendCommand">,
        private readonly onLayoutChange?: () => void,
        private readonly onCollapseChange?: (collapsed: boolean) => void
    ) {
        this.collapsed = readCollapsedPref();

        this.miniDot = el("span", "ah-dm-mini-dot", { hidden: true });
        this.miniText = el("span", "ah-dm-mini-text");
        this.miniBtn = el("button", "ah-dm-mini ol-thin", { type: "button", "aria-expanded": "false" }, [
            this.miniDot,
            this.miniText,
            el("span", "ah-dm-mini-chev", { "aria-hidden": "true" }, ["▾"]),
        ]);
        noFocus(this.miniBtn);
        this.miniBtn.addEventListener("click", () => this.setCollapsed(false, true));

        this.titleEl = el("span", "ah-dm-title ol-thin", {}, [t("sandbox.meterTitle")]);
        this.rarityEl = el("span", "ah-dm-rarity", { hidden: true });
        this.elapsedEl = el("span", "ah-dm-elapsed", { "data-dm-elapsed": "0.0" }, ["0.0s"]);

        this.resetBtn = el("button", "ab ab-gray ah-dm-act", { type: "button", "data-dm-action": "reset", title: t("sandbox.meterReset") }, [
            t("sandbox.meterReset"),
        ]);
        noFocus(this.resetBtn);
        this.resetBtn.addEventListener("click", () => {
            this.lastSortAtMs = -Infinity;
            this.net.sendCommand(this.isSandbox ? "ct_meter" : "training_meter", [this.isSandbox ? "on" : "reset"]);
        });

        this.collapseBtn = el("button", "ab ab-gray ah-dm-act ah-dm-fold", { type: "button", title: t("sandbox.collapse"), "aria-label": t("sandbox.collapse") }, ["▴"]);
        noFocus(this.collapseBtn);
        this.collapseBtn.addEventListener("click", () => this.setCollapsed(true, true));

        this.closeBtn = closeButton("ah-dm-act ah-dm-close", () => {
            if (this.isSandbox) {
                this.net.sendCommand("ct_meter", ["off"]);
            } else {
                this.locallyClosed = true;
                this.closedRev = this.lastRev;
                this.setVisible(false);
                this.net.sendCommand("training_meter", ["close"]);
                this.onLayoutChange?.();
            }
        });
        this.closeBtn.dataset.dmAction = "close";
        this.closeBtn.title = t("sandbox.meterClose");
        this.closeBtn.setAttribute("aria-label", t("sandbox.meterClose"));

        this.headEl = el("div", "ah-dm-head", {}, [
            el("div", "ah-dm-head-left", {}, [this.titleEl, this.rarityEl, this.elapsedEl]),
            el("div", "ah-dm-head-right", {}, [this.resetBtn, this.collapseBtn, this.closeBtn]),
        ]);

        this.ovValEl = el("span", "ah-dm-ov-val ol", { "data-dm-total-dps": "0.0", "data-dm-total-dmg": "0" }, ["0"]);
        this.ovLblEl = el("div", "ah-dm-ov-lbl");
        this.ovWFill = el("i", "ah-dm-ov-w");
        this.ovRFill = el("i", "ah-dm-ov-r");
        this.ovXFill = el("i", "ah-dm-ov-x");
        this.overviewEl = el("div", "ah-dm-overview", {}, [
            el("div", "ah-dm-ov-dps", {}, [this.ovValEl, el("span", "ah-dm-ov-unit", {}, ["DPS"])]),
            el("div", "ah-dm-ov-split", {}, [
                this.ovLblEl,
                el("div", "ah-dm-ov-bar", { "aria-hidden": "true" }, [this.ovWFill, this.ovRFill, this.ovXFill]),
            ]),
        ]);

        this.colEls = [
            el("span", "ah-dm-c-src", {}, [t("sandbox.meterColSource")]),
            el("span", "ah-dm-c-num", {}, [t("sandbox.meterColDamage")]),
            el("span", "ah-dm-c-num", {}, [t("sandbox.meterColDps")]),
            el("span", "ah-dm-c-pct", {}, [t("sandbox.meterColShare")]),
            el("span", "ah-dm-c-hit", {}, [t("sandbox.meterColHitRate")]),
        ];
        this.colsEl = el("div", "ah-dm-cols", {}, this.colEls);
        this.bodyEl = el("div", "ah-dm-body");

        this.root = el("section", "adark ah-dm-panel", { id: "damage-meter", "aria-label": t("sandbox.meterAria"), "data-collapsed": "false" }, [
            this.miniBtn,
            this.headEl,
            this.overviewEl,
            this.colsEl,
            this.bodyEl,
        ]);
        this.root.hidden = true;
        this.syncCollapsedDom();

        for (const evName of ["pointerdown", "mousedown", "touchstart"] as const) {
            this.root.addEventListener(evName, (ev) => ev.stopPropagation());
        }
    }

    private setVisible(show: boolean): boolean {
        if (show === this.visible) return false;
        this.visible = show;
        this.root.hidden = !show;
        toggleClass(this.root, "is-on", show);
        if (show) {
            this.lastRev = -1;
            this.lastSortAtMs = -Infinity;
        }
        return true;
    }

    private syncCollapsedDom(): void {
        const c = this.collapsed;
        toggleClass(this.root, "is-collapsed", c);
        this.root.dataset.collapsed = c ? "true" : "false";
        this.miniBtn.hidden = !c;
        this.headEl.hidden = this.overviewEl.hidden = this.colsEl.hidden = this.bodyEl.hidden = c;
        const activeBtn = c ? this.miniBtn : this.collapseBtn;
        const hiddenBtn = c ? this.collapseBtn : this.miniBtn;
        activeBtn.setAttribute("data-dm-action", "toggle-collapse");
        activeBtn.setAttribute("aria-expanded", String(!c));
        hiddenBtn.removeAttribute("data-dm-action");
    }

    public applyLocale(): void {
        setText(this.titleEl, t("sandbox.meterTitle"));
        setText(this.resetBtn, t("sandbox.meterReset"));
        this.resetBtn.title = t("sandbox.meterReset");
        this.collapseBtn.title = t("sandbox.collapse");
        this.collapseBtn.setAttribute("aria-label", t("sandbox.collapse"));
        this.closeBtn.title = t("sandbox.meterClose");
        this.closeBtn.setAttribute("aria-label", t("sandbox.meterClose"));
        const keys = ["sandbox.meterColSource", "sandbox.meterColDamage", "sandbox.meterColDps", "sandbox.meterColShare", "sandbox.meterColHitRate"] as const;
        keys.forEach((k, i) => setText(this.colEls[i], t(k)));
        this.root.setAttribute("aria-label", t("sandbox.meterAria"));
        this.uiDirty = true;
        if (this.visible && this.lastSnap) this.renderSnapshot(this.lastSnap, performance.now());
    }

    public get isCollapsed(): boolean {
        return this.collapsed;
    }

    public setCollapsed(collapsed: boolean, persist = false): void {
        if (this.collapsed === collapsed) return;
        this.collapsed = collapsed;
        if (persist) {
            try {
                window.localStorage?.setItem(COLLAPSE_KEY, collapsed ? "1" : "0");
            } catch {}
        }
        this.syncCollapsedDom();
        this.uiDirty = true;
        if (this.visible && this.lastSnap) this.renderSnapshot(this.lastSnap, performance.now());
        this.onLayoutChange?.();
        this.onCollapseChange?.(collapsed);
    }

    public toggleGroup(groupKey: string): void {
        if (!groupKey) return;
        if (this.expandedGroups.has(groupKey)) this.expandedGroups.delete(groupKey);
        else this.expandedGroups.add(groupKey);
        this.uiDirty = true;
        if (this.visible && this.lastSnap) this.renderSnapshot(this.lastSnap, performance.now());
        this.onLayoutChange?.();
    }

    private acquireSec(idx: number): SecDom {
        while (this.secPool.length <= idx) {
            const title = el("span", "ah-dm-sec-t");
            const sub = el("span", "ah-dm-sec-s");
            this.secPool.push({ root: el("div", "ah-dm-sec", {}, [title, sub]), title, sub });
        }
        return this.secPool[idx];
    }

    private acquireRow(idx: number): RowDom {
        while (this.rowPool.length <= idx) {
            const chev = el("span", "ah-dm-chev", { "aria-hidden": "true" });
            const pip = el("span", "ah-dm-pip", { "aria-hidden": "true" });
            const name = el("span", "ah-dm-name");
            const count = el("span", "ah-dm-qty");
            const angle = el("span", "ah-dm-ang");
            const src = el("span", "ah-dm-c-src", {}, [chev, pip, name, count, angle]);
            const dmg = el("span", "ah-dm-c-num");
            const dps = el("span", "ah-dm-c-num");
            const pct = el("span", "ah-dm-c-pct");
            const hit = el("span", "ah-dm-c-hit");
            const barFill = el("i", "ah-dm-row-fill");
            const root = el("div", "ah-dm-row", {}, [src, dmg, dps, pct, hit, el("span", "ah-dm-row-bar", { "aria-hidden": "true" }, [barFill])]);
            const slot: RowDom = { root, src, chev, pip, name, count, angle, dmg, dps, pct, hit, barFill, groupKey: "", expandable: false };
            root.addEventListener("click", () => {
                if (slot.expandable && slot.groupKey) this.toggleGroup(slot.groupKey);
            });
            this.rowPool.push(slot);
        }
        return this.rowPool[idx];
    }

    private fillRow(
        dom: RowDom,
        dmRowKind: string,
        dmRef: string,
        label: string,
        titleText: string,
        damage: number,
        dps: number,
        share: number,
        hitText: string,
        barColor: string,
        opts?: {
            groupKey?: string;
            expandable?: boolean;
            expanded?: boolean;
            isChild?: boolean;
            pipColor?: string;
            labelColor?: string;
            countText?: string;
            angleText?: string;
            hitTitle?: string;
            fired?: number;
            hit?: number;
        }
    ): HTMLElement {
        const exp = Boolean(opts?.expandable);
        const opened = Boolean(opts?.expanded);
        dom.groupKey = opts?.groupKey ?? "";
        dom.expandable = exp;
        toggleClass(dom.root, "is-expandable", exp);
        toggleClass(dom.root, "is-expanded", opened);
        toggleClass(dom.root, "is-child", Boolean(opts?.isChild));

        const ds = dom.root.dataset;
        ds.dmRowKind = dmRowKind;
        ds.dmRef = dmRef;
        ds.dmDamage = damage.toFixed(1);
        ds.dmDps = dps.toFixed(1);
        ds.dmFired = String(opts?.fired ?? 0);
        ds.dmHit = String(opts?.hit ?? 0);
        if (exp) {
            dom.root.setAttribute("role", "button");
            dom.root.setAttribute("aria-expanded", String(opened));
            ds.dmGroup = dom.groupKey;
        } else {
            dom.root.removeAttribute("role");
            dom.root.removeAttribute("aria-expanded");
            delete ds.dmGroup;
        }

        setText(dom.chev, exp ? (opened ? "▾" : "▸") : "");
        dom.chev.hidden = !exp;
        dom.pip.hidden = !opts?.pipColor;
        if (opts?.pipColor) setStyle(dom.pip, "background", opts.pipColor);

        setText(dom.name, label);
        setStyle(dom.name, "color", opts?.labelColor ?? "");
        const cnt = opts?.countText ?? "";
        setText(dom.count, cnt);
        dom.count.hidden = !cnt;
        const ang = opts?.angleText ?? "";
        setText(dom.angle, ang);
        dom.angle.hidden = !ang;
        dom.src.title = titleText;

        setText(dom.dmg, fmtVal(damage));
        setText(dom.dps, fmtVal(dps));
        setText(dom.pct, fmtPct(share));
        setText(dom.hit, hitText);
        dom.hit.title = opts?.hitTitle ?? "";
        setStyle(dom.barFill, "background", barColor);
        setStyle(dom.barFill, "transform", `scaleX(${Math.max(0, Math.min(1, share)).toFixed(4)})`);
        return dom.root;
    }

    /** Direct render entry point (used both by live `update` and static preview harnesses). */
    public renderSnapshot(snap: DamageMeterSnapshot, nowMs: number, sandbox = this.isSandbox): void {
        this.isSandbox = sandbox;
        this.lastSnap = snap;
        this.uiDirty = false;
        const showHit = Boolean(snap.showHitRate ?? sandbox);
        toggleClass(this.root, "has-hit-rate", showHit);
        this.root.dataset.mode = sandbox ? "sandbox" : "expedition";

        const elapsedSec = snap.elapsedMs / 1000;
        const targetRarity = snap.targetRarity ?? -1;
        const hasRarity = targetRarity >= 0 && targetRarity <= 7;

        let weaponDmg = 0;
        let reactionDmg = 0;
        let extraDmg = 0;
        const weaponGroups = new Map<string, WeaponGroup>();
        const reactionRows: DamageMeterRow[] = [];
        const extraRows: DamageMeterRow[] = [];

        for (const row of snap.rows) {
            if (row.rowKind === DamageMeterRowKind.Weapon) {
                weaponDmg += row.damage;
                const key = `${row.refId}:${row.rarity}`;
                let g = weaponGroups.get(key);
                if (!g) {
                    g = { key, kind: row.refId as WeaponId, rarity: row.rarity, members: [], damage: 0, fired: 0, hit: 0, hasHitRate: false, firstIndex: row.weaponIndex };
                    weaponGroups.set(key, g);
                }
                g.members.push(row);
                g.damage += row.damage;
                g.fired += row.shotsFired;
                g.hit += row.shotsHit;
                if (row.hasHitRate) g.hasHitRate = true;
            } else if (row.rowKind === DamageMeterRowKind.Reaction) {
                if (row.damage > 0) {
                    reactionDmg += row.damage;
                    reactionRows.push(row);
                }
            } else if (row.damage > 0) {
                extraDmg += row.damage;
                extraRows.push(row);
            }
        }

        const totalDmg = weaponDmg + reactionDmg + extraDmg;
        if (totalDmg < this.lastTotalDmg - 1e-3 || totalDmg === 0) this.lastSortAtMs = -Infinity;
        this.lastTotalDmg = totalDmg;

        const dpsDenom = elapsedSec > 0 ? elapsedSec : 1;
        const totalDps = totalDmg > 0 ? totalDmg / dpsDenom : 0;
        let wPct = 0;
        let rPct = 0;
        let xPct = 0;
        if (totalDmg > 0) {
            wPct = Math.round((weaponDmg / totalDmg) * 100);
            rPct = extraDmg <= 0 ? Math.max(0, 100 - wPct) : Math.min(100 - wPct, Math.round((reactionDmg / totalDmg) * 100));
            xPct = extraDmg > 0 ? Math.max(0, 100 - wPct - rPct) : 0;
        }

        this.miniDot.hidden = !hasRarity;
        if (hasRarity) setStyle(this.miniDot, "background", RARITIES[targetRarity].color);
        setText(this.miniText, t("sandbox.meterMiniSummary", { dps: fmtVal(totalDps), pct: rPct }));

        this.ovValEl.dataset.dmTotalDmg = totalDmg.toFixed(1);
        this.ovValEl.dataset.dmTotalDps = totalDps.toFixed(1);
        if (this.collapsed) return;

        this.rarityEl.hidden = !hasRarity;
        if (hasRarity) {
            const rDef = RARITIES[targetRarity as Rarity];
            setText(this.rarityEl, localizeText(rDef.name));
            setStyle(this.rarityEl, "color", rarityTextColor(targetRarity as Rarity));
            setStyle(this.rarityEl, "borderColor", rDef.color);
        }
        this.elapsedEl.dataset.dmElapsed = elapsedSec.toFixed(1);
        this.elapsedEl.dataset.frozen = snap.frozen ? "true" : "false";
        setText(this.elapsedEl, `${elapsedSec.toFixed(1)}s`);

        setText(this.ovValEl, fmtVal(totalDps));
        setText(this.ovLblEl, t("sandbox.meterSplitLabel", { w: wPct, r: rPct }));
        const inv = totalDmg > 0 ? 100 / totalDmg : 0;
        setStyle(this.ovWFill, "width", `${weaponDmg * inv}%`);
        setStyle(this.ovRFill, "width", `${reactionDmg * inv}%`);
        setStyle(this.ovXFill, "width", `${extraDmg * inv}%`);

        const visibleGroups = Array.from(weaponGroups.values()).filter((g) => g.damage > 0 || !isUtilityOnly(g.kind));
        const keysChanged =
            visibleGroups.length !== this.weaponOrder.length ||
            visibleGroups.some((g) => !this.weaponOrder.includes(g.key)) ||
            reactionRows.length !== this.reactionOrder.length ||
            reactionRows.some((r) => !this.reactionOrder.includes(r.refId));

        if (nowMs - this.lastSortAtMs >= RESORT_MS || keysChanged) {
            visibleGroups.sort((a, b) => b.damage - a.damage || a.firstIndex - b.firstIndex);
            this.weaponOrder = visibleGroups.map((g) => g.key);
            reactionRows.sort((a, b) => b.damage - a.damage || a.refId.localeCompare(b.refId));
            this.reactionOrder = reactionRows.map((r) => r.refId);
            this.childOrder.clear();
            for (const g of visibleGroups) {
                if (g.members.length > 1) {
                    const sorted = g.members.slice().sort((a, b) => b.damage - a.damage || a.mountDeg - b.mountDeg || a.weaponIndex - b.weaponIndex);
                    this.childOrder.set(g.key, sorted.map((m) => m.weaponIndex));
                }
            }
            this.lastSortAtMs = nowMs;
        } else {
            const wRank = new Map(this.weaponOrder.map((k, i) => [k, i]));
            visibleGroups.sort((a, b) => (wRank.get(a.key) ?? 999) - (wRank.get(b.key) ?? 999));
            const rRank = new Map(this.reactionOrder.map((k, i) => [k, i]));
            reactionRows.sort((a, b) => (rRank.get(a.refId) ?? 999) - (rRank.get(b.refId) ?? 999));
        }

        const dash = t("sandbox.meterDash");
        const nodes: HTMLElement[] = [];
        let secIdx = 0;
        let rowIdx = 0;
        const pushSec = (title: string, sub: string) => {
            const s = this.acquireSec(secIdx++);
            setText(s.title, title);
            setText(s.sub, sub);
            nodes.push(s.root);
        };

        if (visibleGroups.length > 0) {
            pushSec(t("sandbox.meterWeapons"), totalDmg > 0 ? `${wPct}%` : "");
            for (const g of visibleGroups) {
                const def = WEAPON_BY_ID[g.kind];
                const baseName = def ? localizeText(def.name) : g.kind;
                const rDef = RARITIES[g.rarity as Rarity];
                const rName = rDef ? localizeText(rDef.name) : "";
                const expandable = g.members.length > 1;
                const expanded = expandable && this.expandedGroups.has(g.key);
                const singleAng = !expandable && g.members[0].mountDeg >= 0 ? `${g.members[0].mountDeg}°` : "";
                const hitTxt = !g.hasHitRate || g.fired <= 0 ? dash : `${Math.min(100, Math.round((g.hit / g.fired) * 100))}%`;
                nodes.push(
                    this.fillRow(
                        this.acquireRow(rowIdx++),
                        "weapon",
                        g.kind,
                        baseName,
                        `${rName} ${baseName}${expandable ? ` ×${g.members.length}` : singleAng ? ` ${singleAng}` : ""}`.trim(),
                        g.damage,
                        g.damage > 0 ? g.damage / dpsDenom : 0,
                        totalDmg > 0 ? g.damage / totalDmg : 0,
                        hitTxt,
                        C_WEP,
                        {
                            groupKey: g.key,
                            expandable,
                            expanded,
                            pipColor: rDef?.color ?? C_WEP,
                            countText: expandable ? `×${g.members.length}` : "",
                            angleText: showHit ? singleAng : "",
                            hitTitle: g.hasHitRate && g.fired > 0 ? `${g.hit}/${g.fired}` : "",
                            fired: g.fired,
                            hit: g.hit,
                        }
                    )
                );

                if (expanded) {
                    const order = this.childOrder.get(g.key);
                    const kids = g.members.slice();
                    if (order) {
                        const cRank = new Map(order.map((wi, i) => [wi, i]));
                        kids.sort((a, b) => (cRank.get(a.weaponIndex) ?? 999) - (cRank.get(b.weaponIndex) ?? 999));
                    } else {
                        kids.sort((a, b) => b.damage - a.damage || a.mountDeg - b.mountDeg || a.weaponIndex - b.weaponIndex);
                    }
                    kids.forEach((m, ci) => {
                        const ang = m.mountDeg >= 0 ? `${m.mountDeg}°` : `#${ci + 1}`;
                        const mHit = !m.hasHitRate || m.shotsFired <= 0 ? dash : `${Math.min(100, Math.round((m.shotsHit / m.shotsFired) * 100))}%`;
                        nodes.push(
                            this.fillRow(
                                this.acquireRow(rowIdx++),
                                "weapon-child",
                                m.refId,
                                ang,
                                `${rName} ${baseName} ${ang}`.trim(),
                                m.damage,
                                m.damage > 0 ? m.damage / dpsDenom : 0,
                                totalDmg > 0 ? m.damage / totalDmg : 0,
                                mHit,
                                C_WEP,
                                { isChild: true, hitTitle: m.hasHitRate && m.shotsFired > 0 ? `${m.shotsHit}/${m.shotsFired}` : "", fired: m.shotsFired, hit: m.shotsHit }
                            )
                        );
                    });
                }
            }
        }

        if (reactionRows.length > 0) {
            pushSec(t("sandbox.meterReactions"), totalDmg > 0 ? `${rPct}%` : "");
            for (const row of reactionRows) {
                const rx = row.refId as Reaction;
                const name = reactionName(rx);
                const rawColor = reactionColor(rx);
                nodes.push(
                    this.fillRow(
                        this.acquireRow(rowIdx++),
                        "reaction",
                        rx,
                        name,
                        name,
                        row.damage,
                        row.damage / dpsDenom,
                        totalDmg > 0 ? row.damage / totalDmg : 0,
                        dash,
                        rawColor,
                        { pipColor: rawColor, labelColor: reactionTextColor(rx) }
                    )
                );
            }
        }

        if (extraRows.length > 0) {
            extraRows.sort((a, b) => b.damage - a.damage || a.rowKind - b.rowKind);
            const hasSkills = extraRows.some((r) => r.rowKind === DamageMeterRowKind.Active || r.rowKind === DamageMeterRowKind.Passive);
            const hasOther = extraRows.some((r) => r.rowKind === DamageMeterRowKind.Other);
            const secTitle = hasSkills && hasOther ? `${t("sandbox.meterSkills")} · ${t("sandbox.meterOther")}` : hasSkills ? t("sandbox.meterSkills") : t("sandbox.meterOther");
            pushSec(secTitle, totalDmg > 0 ? `${xPct}%` : "");
            const sep = getCatalogLocale() === "zh" ? "·" : " · ";
            for (const row of extraRows) {
                const isOther = row.rowKind === DamageMeterRowKind.Other;
                const core = CORE_BY_ID[row.refId as CoreId];
                const label = isOther
                    ? t("sandbox.meterOther")
                    : row.rowKind === DamageMeterRowKind.Active
                      ? `${t("sandbox.meterActivePrefix")}${sep}${core ? localizeText(core.activeSkill.name) : row.refId}`
                      : `${t("sandbox.meterPassivePrefix")}${sep}${core ? localizeText(core.passiveSkill.name) : row.refId}`;
                const color = isOther ? C_OTH : C_SKL;
                nodes.push(
                    this.fillRow(
                        this.acquireRow(rowIdx++),
                        isOther ? "other" : row.rowKind === DamageMeterRowKind.Active ? "active" : "passive",
                        row.refId,
                        label,
                        label,
                        row.damage,
                        row.damage / dpsDenom,
                        totalDmg > 0 ? row.damage / totalDmg : 0,
                        dash,
                        color,
                        { pipColor: color }
                    )
                );
            }
        }

        const children = this.bodyEl.children;
        for (let i = 0; i < nodes.length; i++) {
            if (children[i] !== nodes[i]) this.bodyEl.insertBefore(nodes[i], children[i] ?? null);
        }
        while (this.bodyEl.children.length > nodes.length) {
            this.bodyEl.lastElementChild?.remove();
        }
    }

    public update(state: WorldState, alive: boolean, nowMs: number): boolean {
        const snap = state.damageMeter;
        const rev = state.damageMeterRevision;
        if (!alive || !snap?.active || (this.locallyClosed && rev !== this.closedRev)) {
            this.locallyClosed = false;
        }
        const show = alive && Boolean(snap?.active) && !this.locallyClosed;
        const visChanged = this.setVisible(show);
        if (!show || !snap) return visChanged;

        if (rev === this.lastRev && !this.uiDirty) return visChanged;
        const prevCount = this.bodyEl.children.length;
        this.lastRev = rev;
        this.renderSnapshot(snap, nowMs, state.serverGamemode === "sandbox");
        return visChanged || this.bodyEl.children.length !== prevCount;
    }
}
