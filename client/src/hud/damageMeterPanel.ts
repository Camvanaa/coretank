import {
    CORE_BY_ID,
    DamageMeterRowKind,
    WEAPON_BY_ID,
    type CoreId,
    type DamageMeterRow,
    type WeaponId,
} from "../../../shared/src";
import { getCatalogLocale, localizeText, t } from "../i18n";
import type { DiepNetClient } from "../net/client";
import type { WorldState } from "../protocol/state";
import { el, noFocus, setText, toggleClass } from "../ui/arena/dom";

import { RARITIES } from "../../../shared/src";

function formatDamageValue(value: number): string {
    if (!Number.isFinite(value) || value <= 0) return "0";
    if (value >= 100_000) return `${(value / 1000).toFixed(0)}k`;
    if (value >= 10_000) return `${(value / 1000).toFixed(1)}k`;
    if (value >= 10) return String(Math.round(value));
    return value.toFixed(1);
}

function formatDpsValue(value: number): string {
    if (!Number.isFinite(value) || value <= 0) return "0.0";
    if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
    if (value >= 100) return String(Math.round(value));
    return value.toFixed(1);
}

/** Two of the same weapon differ only in their angle, so it is kept apart and never cut off. */
const mountAngle = (row: DamageMeterRow): string =>
    row.rowKind === DamageMeterRowKind.Weapon && row.mountDeg >= 0 ? `${row.mountDeg}°` : "";

function formatRowLabel(row: DamageMeterRow): string {
    if (row.rowKind === DamageMeterRowKind.Weapon) {
        const def = WEAPON_BY_ID[row.refId as WeaponId];
        const baseName = def ? localizeText(def.name) : row.refId;
        const rarityName = localizeText(RARITIES[row.rarity]?.name ?? { en: "?", zh: "?" });
        return `${baseName} ${rarityName}`;
    }
    const core = CORE_BY_ID[row.refId as CoreId];
    const sep = getCatalogLocale() === "zh" ? "·" : " · ";
    if (row.rowKind === DamageMeterRowKind.Active) {
        const skillName = core ? localizeText(core.activeSkill.name) : row.refId;
        return `${t("sandbox.meterActivePrefix")}${sep}${skillName}`;
    }
    const passiveName = core ? localizeText(core.passiveSkill.name) : row.refId;
    return `${t("sandbox.meterPassivePrefix")}${sep}${passiveName}`;
}

interface MeterRowDom {
    readonly tr: HTMLTableRowElement;
    readonly sourceTd: HTMLTableCellElement;
    readonly name: HTMLElement;
    readonly angle: HTMLElement;
    readonly damageTd: HTMLTableCellElement;
    readonly dpsTd: HTMLTableCellElement;
    readonly hitTd: HTMLTableCellElement;
}

/**
 * Collapsible right-side Sandbox Damage Meter panel (docs/plan/05-modes.md "伤害统计").
 * Placed directly below the scoreboard inside `#arena-hud .ah-tr`, shown ONLY while alive
 * in Sandbox with `ct_meter on`.
 */
export class DamageMeterPanel {
    public readonly root: HTMLElement;

    private readonly titleEl: HTMLElement;
    private readonly elapsedEl: HTMLElement;
    private readonly resetBtn: HTMLButtonElement;
    private readonly collapseBtn: HTMLButtonElement;
    private readonly closeBtn: HTMLButtonElement;
    private readonly colSourceTh: HTMLElement;
    private readonly colDamageTh: HTMLElement;
    private readonly colDpsTh: HTMLElement;
    private readonly colHitTh: HTMLElement;
    private readonly totalLabelTd: HTMLElement;
    private readonly totalDashTd: HTMLElement;
    private readonly bodyEl: HTMLElement;
    private readonly tbody: HTMLTableSectionElement;
    private readonly totalDmgTd: HTMLTableCellElement;
    private readonly totalDpsTd: HTMLTableCellElement;
    private readonly rowDoms: MeterRowDom[] = [];

    private visible = false;
    private collapsed = false;
    private lastRev = -1;

    public constructor(private readonly net: DiepNetClient) {
        this.titleEl = el("span", "ah-dm-title ol-thin", {}, [t("sandbox.meterTitle")]);
        this.elapsedEl = el("span", "ah-dm-elapsed ol-thin", { "data-dm-elapsed": "0.0" }, ["0.0s"]);

        this.resetBtn = el(
            "button",
            "ab ab-gray ah-dm-act",
            { type: "button", "data-dm-action": "reset", title: t("sandbox.meterReset") },
            [t("sandbox.meterReset")]
        );
        noFocus(this.resetBtn);
        this.resetBtn.addEventListener("click", () => this.net.sendCommand("ct_meter", ["on"]));

        this.collapseBtn = el(
            "button",
            "ab ab-gray ah-dm-act",
            { type: "button", "data-dm-action": "toggle-collapse", "aria-expanded": "true" },
            [t("sandbox.collapse")]
        );
        noFocus(this.collapseBtn);
        this.collapseBtn.addEventListener("click", () => this.setCollapsed(!this.collapsed));

        this.closeBtn = el(
            "button",
            "ab ab-red ah-dm-act ah-dm-close",
            { type: "button", "data-dm-action": "close", title: t("sandbox.meterClose"), "aria-label": t("sandbox.meterClose") },
            ["×"]
        );
        noFocus(this.closeBtn);
        this.closeBtn.addEventListener("click", () => this.net.sendCommand("ct_meter", ["off"]));

        const headLeft = el("div", "ah-dm-head-left", {}, [this.titleEl, this.elapsedEl]);
        const headRight = el("div", "ah-dm-head-right", {}, [this.resetBtn, this.collapseBtn, this.closeBtn]);
        const head = el("div", "ah-dm-head", {}, [headLeft, headRight]);

        this.colSourceTh = el("th", "ah-dm-col-src ol-thin", {}, [t("sandbox.meterColSource")]);
        this.colDamageTh = el("th", "ah-dm-col-num ol-thin", {}, [t("sandbox.meterColDamage")]);
        this.colDpsTh = el("th", "ah-dm-col-num ol-thin", {}, [t("sandbox.meterColDps")]);
        this.colHitTh = el("th", "ah-dm-col-num ol-thin", {}, [t("sandbox.meterColHitRate")]);
        const thead = el("thead", "", {}, [
            el("tr", "", {}, [this.colSourceTh, this.colDamageTh, this.colDpsTh, this.colHitTh]),
        ]);
        this.tbody = el("tbody", "");
        this.totalLabelTd = el("td", "ah-dm-col-src ol-thin", {}, [t("sandbox.meterTotal")]);
        this.totalDmgTd = el("td", "ah-dm-col-num ol-thin", { "data-dm-total-dmg": "0" }, ["0"]);
        this.totalDpsTd = el("td", "ah-dm-col-num ol-thin", { "data-dm-total-dps": "0.0" }, ["0.0"]);
        this.totalDashTd = el("td", "ah-dm-col-num ol-thin", {}, [t("sandbox.meterDash")]);
        const tfoot = el("tfoot", "", {}, [
            el("tr", "ah-dm-total-row", {}, [
                this.totalLabelTd,
                this.totalDmgTd,
                this.totalDpsTd,
                this.totalDashTd,
            ]),
        ]);

        const table = el("table", "ah-dm-table", {}, [thead, this.tbody, tfoot]);
        this.bodyEl = el("div", "ah-dm-body", {}, [table]);

        this.root = el(
            "section",
            "adark ah-dm-panel",
            {
                id: "damage-meter",
                "aria-label": t("sandbox.meterAria"),
                "data-collapsed": "false",
            },
            [head, this.bodyEl]
        );
        this.root.hidden = true;

        // Keep panel clicks from firing weapons on the gameplay canvas
        for (const evName of ["pointerdown", "mousedown", "touchstart"] as const) {
            this.root.addEventListener(evName, (ev) => ev.stopPropagation());
        }
    }

    public applyLocale(): void {
        setText(this.titleEl, t("sandbox.meterTitle"));
        setText(this.resetBtn, t("sandbox.meterReset"));
        this.resetBtn.title = t("sandbox.meterReset");
        setText(this.collapseBtn, this.collapsed ? "▾" : t("sandbox.collapse"));
        this.closeBtn.title = t("sandbox.meterClose");
        this.closeBtn.setAttribute("aria-label", t("sandbox.meterClose"));
        setText(this.colSourceTh, t("sandbox.meterColSource"));
        setText(this.colDamageTh, t("sandbox.meterColDamage"));
        setText(this.colDpsTh, t("sandbox.meterColDps"));
        setText(this.colHitTh, t("sandbox.meterColHitRate"));
        setText(this.totalLabelTd, t("sandbox.meterTotal"));
        setText(this.totalDashTd, t("sandbox.meterDash"));
        this.root.setAttribute("aria-label", t("sandbox.meterAria"));
        this.lastRev = -1;
    }

    public setCollapsed(collapsed: boolean): void {
        if (this.collapsed === collapsed) return;
        this.collapsed = collapsed;
        toggleClass(this.root, "is-collapsed", collapsed);
        this.root.dataset.collapsed = collapsed ? "true" : "false";
        this.bodyEl.hidden = collapsed;
        this.collapseBtn.setAttribute("aria-expanded", String(!collapsed));
        setText(this.collapseBtn, collapsed ? "▾" : t("sandbox.collapse"));
    }

    private ensureRowCount(count: number): void {
        while (this.rowDoms.length < count) {
            const name = el("span", "ah-dm-name"), angle = el("span", "");
            const sourceTd = el("td", "ah-dm-col-src ol-thin", {}, [el("div", "ah-dm-src", {}, [name, angle])]);
            const damageTd = el("td", "ah-dm-col-num ol-thin");
            const dpsTd = el("td", "ah-dm-col-num ol-thin");
            const hitTd = el("td", "ah-dm-col-num ol-thin");
            const tr = el("tr", "", {}, [sourceTd, damageTd, dpsTd, hitTd]);
            this.tbody.append(tr);
            this.rowDoms.push({ tr, sourceTd, name, angle, damageTd, dpsTd, hitTd });
        }
        for (let i = 0; i < this.rowDoms.length; i++) {
            this.rowDoms[i].tr.hidden = i >= count;
        }
    }

    public update(state: WorldState, alive: boolean): boolean {
        const snap = state.damageMeter;
        const show = alive && state.serverGamemode === "sandbox" && Boolean(snap?.active);
        let layoutChanged = false;
        if (show !== this.visible) {
            this.visible = show;
            this.root.hidden = !show;
            toggleClass(this.root, "is-on", show);
            layoutChanged = true;
            if (show) {
                this.lastRev = -1;
            }
        }
        if (!show || !snap) return layoutChanged;

        if (state.damageMeterRevision === this.lastRev) return layoutChanged;
        this.lastRev = state.damageMeterRevision;

        const elapsedSec = snap.elapsedMs / 1000;
        const elapsedStr = `${elapsedSec.toFixed(1)}s`;
        this.elapsedEl.dataset.dmElapsed = elapsedSec.toFixed(1);
        setText(this.elapsedEl, elapsedStr);

        const prevLen = this.rowDoms.length;
        this.ensureRowCount(snap.rows.length);
        if (snap.rows.length !== prevLen) layoutChanged = true;

        let totalDamage = 0;
        const dash = t("sandbox.meterDash");
        for (let i = 0; i < snap.rows.length; i++) {
            const row = snap.rows[i];
            const dom = this.rowDoms[i];
            totalDamage += row.damage;
            const dps = elapsedSec > 0 ? row.damage / elapsedSec : 0;
            const label = formatRowLabel(row), angle = mountAngle(row);

            dom.tr.dataset.dmRowKind =
                row.rowKind === DamageMeterRowKind.Weapon
                    ? "weapon"
                    : row.rowKind === DamageMeterRowKind.Active
                      ? "active"
                      : "passive";
            dom.tr.dataset.dmRef = row.refId;
            dom.tr.dataset.dmDamage = row.damage.toFixed(1);
            dom.tr.dataset.dmDps = dps.toFixed(1);
            dom.tr.dataset.dmFired = String(row.shotsFired);
            dom.tr.dataset.dmHit = String(row.shotsHit);

            setText(dom.name, label);
            setText(dom.angle, angle);
            dom.sourceTd.title = `${label} ${angle}`.trim();
            setText(dom.damageTd, formatDamageValue(row.damage));
            setText(dom.dpsTd, formatDpsValue(dps));

            if (!row.hasHitRate || row.shotsFired <= 0) {
                setText(dom.hitTd, dash);
                dom.hitTd.title = "";
            } else {
                const pct = Math.min(100, Math.round((row.shotsHit / row.shotsFired) * 100));
                setText(dom.hitTd, `${pct}%`);
                dom.hitTd.title = `${row.shotsHit}/${row.shotsFired}`;
            }
        }

        const totalDps = elapsedSec > 0 ? totalDamage / elapsedSec : 0;
        this.totalDmgTd.dataset.dmTotalDmg = totalDamage.toFixed(1);
        this.totalDpsTd.dataset.dmTotalDps = totalDps.toFixed(1);
        setText(this.totalDmgTd, formatDamageValue(totalDamage));
        setText(this.totalDpsTd, formatDpsValue(totalDps));

        return layoutChanged;
    }
}
