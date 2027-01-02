import { WEAPON_BY_ID, type Rarity, type WeaponId } from "../../../shared/src";
import { SPIRAL_GUNS, SPIRAL_START_CHECKPOINTS, isSpiralBossWave, pickCount, startOptions } from "../../../shared/src/catalog/spiral";
import type { SpiralAction, SpiralRanks, SpiralState } from "../../../shared/src/spiral";
import { requestSpiralRanks } from "../account";
import { localizeText, t } from "../i18n";
import { spiralReasonText, st } from "../i18n/spiral";
import { ColorId } from "../protocol/constants";
import type { WorldState } from "../protocol/state";
import type { TankPreviewSource } from "../render/geometry";
import { isSpiralUnlocked, spiralChapterProgress } from "../render/spiralMap";
import { el, noFocus, setShown, setStyle, setText, toggleClass, withIcon } from "../ui/arena/dom";
import { SILHOUETTES } from "../ui/arena/icons";
import { TankCanvas } from "../ui/arena/tankCanvas";
import { isReducedMotion } from "../ui/components/alloyFly";
import { createBarrelCell } from "../ui/components/barrelCell";
import { BarFill } from "../ui/components/bar";
import { getUiRenderContext } from "../ui/components/renderContext";

const PI2 = Math.PI * 2;
const READY_MS = 20_000;
const EXIT_MS = 140;
/** A list this fresh is shown again without asking. */
const RANKS_FRESH_MS = 15_000;
/** Holding − or + goes on after the first of these, at the pace of the second. */
const HOLD_MS = [380, 70] as const;

/** The groove of the island: how often it goes round, and where it starts and ends in radii of the island. */
const TURNS = 1.62, INNER = .46, OUTER = .87, START_ANGLE = -Math.PI * .62;
const SEA = { mid: "#375978", shallow: "#466e91", wave: "#3b5f80" } as const;
const ISLAND = { ground: "#9fb0c0", edge: "#65788b", ring: "#8699ab", groove: "#7d90a3", grooveEdge: "#6b7e91", open: "#d3dfe9", way: "#3ea8db", pad: "#bccad6" } as const;

type Tab = "ranks" | "drops" | "rules";
const TABS: readonly { readonly id: Tab; readonly icon: string }[] = [
    { id: "ranks", icon: SILHOUETTES.trophy },
    { id: "drops", icon: SILHOUETTES.bag },
    { id: "rules", icon: SILHOUETTES.book },
];

export interface SpiralDockHost {
    readonly send: (action: SpiralAction) => boolean;
    readonly close: () => void;
    readonly tank: () => TankPreviewSource | null;
}

interface WaveNode {
    readonly wave: number;
    readonly btn: HTMLButtonElement;
}

/** The waves on the groove: the checkpoints, and the highest start of the crew between them. */
function wavesOnWay(maxStart: number): number[] {
    return [...new Set([...SPIRAL_START_CHECKPOINTS, maxStart])].sort((a, b) => a - b);
}

export function clampSelectedWave(selected: number, options: readonly number[], serverWave?: number): number {
    const list = options.length > 0 ? options : [1];
    const min = list[0];
    const max = list[list.length - 1];
    if (Number.isSafeInteger(selected) && selected >= min && selected <= max) return selected;
    if (serverWave !== undefined && Number.isSafeInteger(serverWave) && serverWave >= min && serverWave <= max) {
        return serverWave;
    }
    return max;
}

/** The best wave that opens a start from `wave`. */
const recordFor = (wave: number): number => Math.ceil(wave * 3 / 2);

/**
 * The start of a Deep Spiral run, a scene like the hangar: the own tank on the island in the sea, around it the spiral
 * with the waves to start from, at the left the coloured tabs of the panel at the right. While a crew confirms, the same
 * scene counts down.
 */
export class SpiralDock {
    public readonly root: HTMLElement;
    private readonly sea = el("canvas", "sp-dock-sea", { "aria-hidden": "true" });
    private readonly way = el("canvas", "sp-dock-way", { "aria-hidden": "true" });
    private readonly tank = new TankCanvas(getUiRenderContext().sprites);
    private readonly nodes = el("div", "sp-dock-nodes", { role: "radiogroup" });
    private readonly mark = el("div", "sp-dock-mark ol-thin", { "aria-hidden": "true" });
    private readonly island: HTMLElement;

    private readonly backBtn = withIcon(el("button", "ab ab-gray sp-dock-icon", { type: "button" }), SILHOUETTES.back);
    private readonly reloadBtn = withIcon(el("button", "ab ab-gray sp-dock-icon", { type: "button" }), SILHOUETTES.turn);
    private readonly title = el("h2", "sp-dock-title ol");
    private readonly best = el("span", "sp-dock-best ol-thin");

    private readonly notice = el("div", "sp-dock-notice ol-thin", { role: "status", hidden: true });
    private readonly hint = el("span", "sp-dock-hint ol-thin");
    private readonly perks = el("span", "sp-dock-pill is-perk ol-thin");
    private readonly foes = el("span", "sp-dock-pill ol-thin");
    private readonly skipped = el("span", "sp-dock-pill is-skip ol-thin");
    private readonly crew = el("div", "sp-dock-crew");

    private readonly lessBtn = el("button", "ab ab-gray sp-dock-step ol", { type: "button" }, ["−"]);
    private readonly moreBtn = el("button", "ab ab-gray sp-dock-step ol", { type: "button" }, ["+"]);
    private readonly waveFill = new BarFill(1, ISLAND.way, true);
    private readonly waveText = el("span", "sp-dock-bar-text ol-thin");
    private readonly slider = el("input", "sp-dock-slider", { type: "range", min: "1", max: "1", step: "1", value: "1" });
    private readonly sailBtn = el("button", "ab ab-green sp-dock-go ol", { type: "button" });
    private readonly chooseRow: HTMLElement;

    private readonly countFill = new BarFill(1, ISLAND.way, true);
    private readonly countText = el("span", "sp-dock-bar-text ol-thin");
    private readonly cancelBtn = el("button", "ab ab-red sp-dock-go ol", { type: "button" });
    private readonly confirmBtn = el("button", "ab ab-green sp-dock-go ol", { type: "button" });
    private readonly readyRow: HTMLElement;

    private readonly tabs = new Map<Tab, { btn: HTMLButtonElement; label: HTMLElement }>();
    private readonly panel: HTMLElement;
    private readonly panelTitle = el("h3", "sp-dock-panel-title ol-thin");
    private readonly panelNote = el("span", "sp-dock-panel-note ol-thin");
    private readonly panelBody = el("div", "sp-dock-panel-body ct-scroll");
    private readonly panelFoot = el("div", "sp-dock-panel-foot", { hidden: true });

    private open = false;
    private closing = 0;
    private tab: Tab = "ranks";
    private wave = 1;
    private maxStart = 1;
    private canChoose = false;
    private waveNodes: WaveNode[] = [];
    private radius = 0;
    private aim = START_ANGLE;
    private aimed = Number.NaN;
    private layoutStale = true;
    private source: TankPreviewSource | null = null;
    private wayKey = "";
    private nodesKey = "";
    private crewKey = "";
    private panelKey = "";
    private ranks: SpiralRanks | null = null;
    private ranksAt = -Infinity;
    private ranksState: "idle" | "loading" | "failed" = "idle";

    public constructor(private readonly host: SpiralDockHost) {
        const act = (btn: HTMLButtonElement, run: () => void) => { noFocus(btn); btn.addEventListener("click", run); };
        act(this.backBtn, () => host.close());
        act(this.reloadBtn, () => { host.send({ action: "inspect" }); this.loadRanks(true); });
        act(this.sailBtn, () => host.send({ action: "start", wave: this.wave }));
        act(this.confirmBtn, () => host.send({ action: "ready" }));
        act(this.cancelBtn, () => host.send({ action: "cancel" }));
        this.holdable(this.lessBtn, -1);
        this.holdable(this.moreBtn, 1);
        this.slider.addEventListener("input", () => this.choose(this.slider.valueAsNumber));

        this.tank.el.classList.add("sp-dock-tank");
        this.island = el("div", "sp-dock-island", {}, [this.way, this.tank.el, this.nodes, this.mark]);
        this.chooseRow = el("div", "sp-dock-bar-row", {}, [
            this.lessBtn,
            el("div", "sp-dock-bar", {}, [this.waveFill.root, this.waveText, this.slider]),
            this.moreBtn,
            this.sailBtn,
        ]);
        this.readyRow = el("div", "sp-dock-bar-row", { hidden: true }, [
            this.cancelBtn,
            el("div", "sp-dock-bar", {}, [this.countFill.root, this.countText]),
            this.confirmBtn,
        ]);
        const nav = el("nav", "sp-dock-nav", {}, TABS.map(({ id, icon }) => {
            const label = el("span", "sp-dock-tab-label ol-thin");
            const btn = el("button", "sp-dock-tab", { type: "button", "data-tab": id }, [withIcon(el("span", "sp-dock-tab-icon"), icon), label]);
            act(btn, () => { this.tab = id; this.syncPanel(); });
            this.tabs.set(id, { btn, label });
            return btn;
        }));
        this.panel = el("aside", "sp-dock-panel", {}, [
            el("header", "sp-dock-panel-head", {}, [this.panelTitle, this.panelNote]),
            this.panelBody,
            this.panelFoot,
        ]);
        this.root = el("section", "sp-dock", { role: "dialog", "aria-modal": "true", hidden: true }, [
            this.sea,
            el("div", "sp-dock-shell", {}, [
                el("header", "sp-dock-top", {}, [this.backBtn, this.title, this.best, this.reloadBtn]),
                el("div", "sp-dock-body", {}, [
                    el("div", "sp-dock-stage", {}, [
                        this.island,
                        this.notice,
                        el("div", "sp-dock-notes", {}, [this.hint, this.perks, this.foes, this.skipped]),
                        this.crew,
                        this.chooseRow,
                        this.readyRow,
                    ]),
                    nav,
                    this.panel,
                ]),
            ]),
        ]);
        new ResizeObserver(() => { this.layoutStale = true; }).observe(this.island);
        this.applyLocale();
    }

    public get isOpen(): boolean {
        return this.open;
    }

    public setOpen(open: boolean): void {
        if (open === this.open) return;
        this.open = open;
        window.clearTimeout(this.closing);
        if (!open) {
            toggleClass(this.root, "is-on", false);
            if (isReducedMotion()) setShown(this.root, false);
            else this.closing = window.setTimeout(() => setShown(this.root, false), EXIT_MS);
            return;
        }
        setShown(this.root, true);
        this.layoutStale = true;
        this.source = this.host.tank();
        this.aimed = Number.NaN;
        void this.root.offsetWidth;
        toggleClass(this.root, "is-on", true);
        this.loadRanks(false);
    }

    public applyLocale(): void {
        this.root.setAttribute("aria-label", st("spiral.dockTitle"));
        for (const [btn, label] of [[this.backBtn, st("spiral.close")], [this.reloadBtn, st("spiral.refresh")],
            [this.lessBtn, st("spiral.wavePrev")], [this.moreBtn, st("spiral.waveNext")]] as const) {
            btn.setAttribute("aria-label", label);
            btn.title = label;
        }
        this.slider.setAttribute("aria-label", st("spiral.waveSliderLabel"));
        this.nodes.setAttribute("aria-label", st("spiral.startLabel"));
        setText(this.sailBtn, st("spiral.sail"));
        setText(this.cancelBtn, st("spiral.cancelBtn"));
        for (const [id, { label }] of this.tabs) setText(label, st(`spiral.tab.${id}`));
        this.nodesKey = this.crewKey = this.panelKey = "";
    }

    /** Draws the scene from what the server last said. */
    public update(state: WorldState, now: number, asking: boolean): void {
        const { spiral } = state;
        const ready = spiral?.phase === "ready", unlocked = spiral ? spiral.unlocked : isSpiralUnlocked(state.story?.steps);
        const leader = spiral?.leader ?? true, best = spiral?.best ?? 0;
        this.maxStart = Math.max(1, spiral?.maxStart ?? 1);
        this.canChoose = leader && unlocked && !ready;
        if (ready) this.wave = spiral!.wave;
        else this.wave = clampSelectedWave(this.wave, startOptions(this.maxStart), spiral?.wave);

        setText(this.title, st(ready ? "spiral.readyTitle" : "spiral.name"));
        setText(this.best, best > 0 ? st("spiral.best", { wave: best }) : st("spiral.bestNone"));
        setShown(this.backBtn, !ready);
        setShown(this.reloadBtn, !ready);
        setShown(this.chooseRow, !ready);
        setShown(this.readyRow, ready);

        let notice = unlocked && spiral?.reason === "locked" ? st("spiral.reason.teammateLocked") : spiralReasonText(spiral?.reason);
        if (!notice && !unlocked) notice = st("spiral.chapterProgress", { done: spiralChapterProgress(state.story?.steps) });
        else if (!notice && asking && !spiral) notice = st("spiral.loading");
        setShown(this.notice, Boolean(notice));
        setText(this.notice, notice ?? "");
        toggleClass(this.notice, "is-warn", !unlocked || Boolean(spiral?.reason && spiral.reason !== "cancelled"));

        this.syncChoice(spiral, leader);
        this.sailBtn.disabled = !unlocked || !leader || !spiral;
        if (ready) this.syncCountdown(spiral!, state.spiralReceived, now);
        this.syncCrew(spiral, ready);
        this.syncNodes();
        this.syncPanel();
        if (this.layoutStale) this.layout();
        this.turnTank();
    }

    private choose(wave: number): void {
        if (!this.canChoose || !Number.isFinite(wave)) return;
        this.wave = Math.max(1, Math.min(this.maxStart, Math.round(wave)));
    }

    /** One wave at a click, and on and on while held. */
    private holdable(btn: HTMLButtonElement, by: 1 | -1): void {
        noFocus(btn);
        let timer = 0;
        const stop = () => window.clearTimeout(timer);
        const go = (wait: number) => { timer = window.setTimeout(() => { this.choose(this.wave + by); go(HOLD_MS[1]); }, wait); };
        btn.addEventListener("pointerdown", (e) => {
            if (e.button !== 0) return;
            stop();
            this.choose(this.wave + by);
            go(HOLD_MS[0]);
        });
        for (const type of ["pointerup", "pointerleave", "pointercancel"] as const) btn.addEventListener(type, stop);
        // From the keyboard
        btn.addEventListener("click", (e) => { if (e.detail === 0) this.choose(this.wave + by); });
    }

    private syncChoice(spiral: SpiralState | undefined, leader: boolean): void {
        const { wave, maxStart, canChoose } = this;
        this.slider.max = String(maxStart);
        if (this.slider.valueAsNumber !== wave) this.slider.value = String(wave);
        this.slider.disabled = !canChoose || maxStart <= 1;
        this.lessBtn.disabled = !canChoose || wave <= 1;
        this.moreBtn.disabled = !canChoose || wave >= maxStart;
        this.waveFill.set(maxStart > 1 ? .08 + .92 * (wave - 1) / (maxStart - 1) : 1);
        setText(this.waveText, st("spiral.startWave", { wave }));
        setText(this.hint, leader ? st((spiral?.members.length ?? 1) > 1 ? "spiral.startMaxNoteParty" : "spiral.startMaxNote", { wave: maxStart }) : st("spiral.startLeaderOnly"));

        const picks = pickCount(wave - 1);
        setShown(this.perks, picks > 0);
        setText(this.perks, st("spiral.briefPerksCount", { count: picks }));
        const foes = wave >= 70 ? "spiral.briefTierAllSuper" : wave >= 60 ? "spiral.briefTierSuperBoss" : wave >= 46 ? "spiral.briefTierSuperMob" : isSpiralBossWave(wave) ? "spiral.briefTierBoss" : null;
        setShown(this.foes, foes !== null);
        if (foes) setText(this.foes, st(foes));
        toggleClass(this.foes, "is-danger", wave >= 46);
        setShown(this.skipped, wave > 1);
        setText(this.skipped, st("spiral.briefLootSkip"));
    }

    private syncCountdown(spiral: SpiralState, received: number, now: number): void {
        const left = Math.max(0, (spiral.ms ?? 0) - Math.max(0, now - received)), secs = Math.ceil(left / 1000);
        this.countFill.set(left / Math.max(READY_MS, spiral.ms ?? 0), secs <= 5 ? "#f14e54" : ISLAND.way);
        setText(this.countText, `${st("spiral.startWave", { wave: spiral.wave })} · ${st("spiral.countdown", { secs })}`);
        const confirmed = Boolean(spiral.members.find((m) => m.self)?.ready);
        setText(this.confirmBtn, st(confirmed ? "spiral.readyYes" : "spiral.confirmBtn"));
        this.confirmBtn.disabled = confirmed;
    }

    private syncCrew(spiral: SpiralState | undefined, ready: boolean): void {
        const members = spiral?.members ?? [];
        const key = `${+ready}|${members.map((m) => `${m.name}:${+m.ready}:${+m.alive}:${+m.self}`).join("|")}`;
        if (key === this.crewKey) return;
        this.crewKey = key;
        setShown(this.crew, members.length > 1 || ready);
        this.crew.replaceChildren(...members.map((m) => {
            const mood = ready ? (m.ready ? "is-ok" : "is-wait") : m.alive ? "" : "is-away";
            const note = ready ? st(m.ready ? "spiral.readyYes" : "spiral.readyWait") : m.alive ? "" : st("spiral.awayFields");
            return el("span", `sp-dock-mate ol-thin ${mood}${m.self ? " is-self" : ""}`, {}, [
                el("span", "sp-dock-mate-name", {}, [m.name || t("hud.unnamed")]),
                ...(note ? [el("span", "sp-dock-mate-note", {}, [note])] : []),
            ]);
        }));
    }

    // ---- The island ----

    private syncNodes(): void {
        const waves = wavesOnWay(this.maxStart), key = waves.join(",");
        if (key !== this.nodesKey) {
            this.nodesKey = key;
            this.wayKey = "";
            this.waveNodes = waves.map((wave) => {
                const btn = el("button", "sp-dock-node ol-thin", { type: "button", role: "radio", "data-wave": wave }, [String(wave)]);
                noFocus(btn);
                btn.addEventListener("click", () => this.choose(wave));
                return { wave, btn };
            });
            this.nodes.replaceChildren(...this.waveNodes.map(({ btn }) => btn));
            this.placeNodes();
        }
        const wayKey = `${this.wave}|${this.maxStart}|${+this.canChoose}|${this.radius}|${key}`;
        if (wayKey === this.wayKey) return;
        this.wayKey = wayKey;
        for (const { wave, btn } of this.waveNodes) {
            const open = wave <= this.maxStart;
            btn.disabled = !open || !this.canChoose;
            toggleClass(btn, "is-closed", !open);
            toggleClass(btn, "is-past", wave < this.wave);
            toggleClass(btn, "is-on", wave === this.wave);
            btn.setAttribute("aria-checked", String(wave === this.wave));
            btn.title = open ? st("spiral.startWave", { wave }) : st("spiral.nodeClosed", { wave: recordFor(wave) });
        }
        const on = this.waveNodes.some(({ wave }) => wave === this.wave), at = this.pointAt(this.share(this.wave));
        setShown(this.mark, !on);
        setText(this.mark, String(this.wave));
        setStyle(this.mark, "left", `${at.x.toFixed(1)}px`);
        setStyle(this.mark, "top", `${at.y.toFixed(1)}px`);
        this.drawWay();
    }

    /** How far along the groove a wave lies, from 0 to 1. */
    private share(wave: number): number {
        const waves = this.waveNodes, last = waves.length - 1;
        if (last < 1) return 0;
        const next = waves.findIndex((node) => node.wave >= wave);
        if (next <= 0) return next === 0 ? 0 : 1;
        const a = waves[next - 1].wave, b = waves[next].wave;
        return (next - 1 + (wave - a) / (b - a)) / last;
    }

    /** A place on the groove from the corner of the island's box. */
    private pointAt(share: number): { x: number; y: number; angle: number } {
        const angle = START_ANGLE + share * TURNS * PI2, r = this.radius * (INNER + (OUTER - INNER) * share);
        return { x: this.island.clientWidth / 2 + r * Math.cos(angle), y: this.island.clientHeight / 2 + r * Math.sin(angle), angle };
    }

    private placeNodes(): void {
        const last = this.waveNodes.length - 1;
        this.waveNodes.forEach(({ btn }, i) => {
            const { x, y } = this.pointAt(last ? i / last : 0);
            setStyle(btn, "left", `${x.toFixed(1)}px`);
            setStyle(btn, "top", `${y.toFixed(1)}px`);
        });
    }

    private layout(): void {
        const { clientWidth: w, clientHeight: h } = this.island;
        if (!w || !h) return;
        this.layoutStale = false;
        this.radius = Math.max(90, Math.min(330, w / 2 - 6, h / 2 - 4));
        setStyle(this.island, "--node", `${Math.round(Math.max(25, Math.min(42, this.radius * .14)))}px`);
        this.placeNodes();
        this.drawSea();
        this.aimed = Number.NaN;
        this.wayKey = "";
        this.syncNodes();
    }

    private static prepare(canvas: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D {
        const dpr = Math.min(window.devicePixelRatio || 1, 2), pw = Math.round(w * dpr), ph = Math.round(h * dpr);
        if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
        const ctx = canvas.getContext("2d")!;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);
        ctx.lineCap = ctx.lineJoin = "round";
        return ctx;
    }

    /** Sea, shelves and island: what only a change of size moves. */
    private drawSea(): void {
        const { clientWidth: w, clientHeight: h } = this.root, ctx = SpiralDock.prepare(this.sea, w, h);
        const outer = this.root.getBoundingClientRect(), box = this.island.getBoundingClientRect(), scale = outer.width / w || 1;
        const cx = (box.left - outer.left) / scale + this.island.clientWidth / 2, cy = (box.top - outer.top) / scale + this.island.clientHeight / 2, R = this.radius;
        const blob = (r: number, seed: number) => {
            ctx.beginPath();
            for (let i = 0; i <= 72; i++) {
                const a = i / 72 * PI2, d = r * (1 + .022 * Math.sin(a * 5 + seed) + .016 * Math.cos(a * 8 - seed * 2));
                ctx.lineTo(cx + d * Math.cos(a), cy + d * Math.sin(a));
            }
            ctx.closePath();
        };
        ctx.strokeStyle = SEA.wave;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        for (let j = 0; j * 46 < h + 46; j++) for (let i = 0; i * 118 < w + 118; i++) {
            const x = i * 118 + (j * 53 + i * 31) % 84, y = j * 46 + (i * 29 + j * 17) % 24, len = 16 + (i * 7 + j * 11) % 3 * 8;
            if (Math.hypot(x - cx, y - cy) < R * 1.36) continue;
            ctx.moveTo(x - len, y);
            ctx.lineTo(x + len, y);
        }
        ctx.stroke();
        ctx.fillStyle = SEA.mid;
        blob(R * 1.25, 1);
        ctx.fill();
        ctx.fillStyle = SEA.shallow;
        blob(R * 1.11, 2);
        ctx.fill();

        // The pier, towards the coast
        const pier = Math.PI * .8, ux = Math.cos(pier), uy = Math.sin(pier), half = R * .055;
        const plank = (d: number, wide: number) => [cx + ux * d - uy * wide, cy + uy * d + ux * wide] as const;
        ctx.beginPath();
        for (const [d, wide] of [[R * .96, -half], [R * 1.3, -half], [R * 1.3, half], [R * .96, half]]) ctx.lineTo(...plank(d, wide));
        ctx.closePath();
        ctx.fillStyle = "#b98a50";
        ctx.fill();
        ctx.strokeStyle = "#593b1d";
        ctx.lineWidth = Math.max(3, R * .014);
        ctx.stroke();
        ctx.beginPath();
        for (let i = 1; i < 6; i++) { ctx.moveTo(...plank(R * (.99 + i * .05), -half * .8)); ctx.lineTo(...plank(R * (.99 + i * .05), half * .8)); }
        ctx.strokeStyle = "#916738";
        ctx.lineWidth = Math.max(2, R * .008);
        ctx.stroke();

        const edge = Math.max(5, R * .024);
        ctx.beginPath();
        ctx.arc(cx, cy, R - edge / 2, 0, PI2);
        ctx.fillStyle = ISLAND.ground;
        ctx.fill();
        ctx.strokeStyle = ISLAND.edge;
        ctx.lineWidth = edge;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx, cy, R * .335, 0, PI2);
        ctx.fillStyle = ISLAND.pad;
        ctx.fill();
        ctx.strokeStyle = ISLAND.ring;
        ctx.lineWidth = Math.max(2, R * .009);
        ctx.stroke();
    }

    /** The groove: the way to the chosen wave, what is open beyond it, and the rest. */
    private drawWay(): void {
        const { clientWidth: w, clientHeight: h } = this.island, R = this.radius;
        if (!R) return;
        const ctx = SpiralDock.prepare(this.way, w, h);
        const stroke = (from: number, to: number, color: string, width: number) => {
            const steps = Math.max(2, Math.ceil((to - from) * 160));
            ctx.beginPath();
            for (let i = 0; i <= steps; i++) { const { x, y } = this.pointAt(from + (to - from) * i / steps); ctx.lineTo(x, y); }
            ctx.strokeStyle = color;
            ctx.lineWidth = width;
            ctx.stroke();
        };
        stroke(0, 1, ISLAND.grooveEdge, R * .088);
        stroke(0, 1, ISLAND.groove, R * .066);
        const open = this.share(this.maxStart), here = this.share(this.wave);
        if (open > 0) stroke(0, open, ISLAND.open, R * .034);
        if (here > 0) stroke(0, here, ISLAND.way, R * .046);
    }

    /** The tank looks at the chosen wave. */
    private turnTank(): void {
        const { radius: R } = this;
        if (!R) return;
        const { angle } = this.pointAt(this.share(this.wave));
        const off = Math.atan2(Math.sin(angle - this.aim), Math.cos(angle - this.aim));
        this.aim = Math.abs(off) < .004 || isReducedMotion() || Number.isNaN(this.aimed) ? angle : this.aim + off * .2;
        if (this.aim === this.aimed) return;
        this.aimed = this.aim;
        const size = Math.round(R * .62);
        this.tank.draw(this.source, getUiRenderContext().palette, size, Math.min(window.devicePixelRatio || 1, 2), .25 * size / 54, this.aim, .5, false, size, ColorId.Tank, size / 2);
        setStyle(this.tank.el, "width", `${size}px`);
        setStyle(this.tank.el, "height", `${size}px`);
    }

    // ---- The panel ----

    private loadRanks(force: boolean): void {
        if (this.ranksState === "loading" || !force && performance.now() - this.ranksAt < RANKS_FRESH_MS) return;
        this.ranksState = "loading";
        requestSpiralRanks().then((ranks) => {
            this.ranks = ranks;
            this.ranksAt = performance.now();
            this.ranksState = "idle";
        }, () => { this.ranksState = "failed"; }).finally(() => { this.panelKey = ""; });
    }

    private syncPanel(): void {
        const firstBoss = Math.max(5, Math.ceil(this.wave / 5) * 5);
        const key = `${this.tab}|${this.tab === "drops" ? firstBoss : this.tab === "ranks" ? `${this.ranksState}:${this.ranksAt}` : ""}`;
        if (key === this.panelKey) return;
        const sameTab = this.panelKey.startsWith(`${this.tab}|`), scroll = this.panelBody.scrollTop;
        this.panelKey = key;
        this.root.dataset.tab = this.tab;
        for (const [id, { btn }] of this.tabs) {
            toggleClass(btn, "is-active", id === this.tab);
            btn.setAttribute("aria-pressed", String(id === this.tab));
        }
        setText(this.panelTitle, st(`spiral.panel.${this.tab}`));
        setText(this.panelNote, "");
        setShown(this.panelFoot, false);
        if (this.tab === "ranks") this.drawRanks();
        else if (this.tab === "drops") this.drawDrops(firstBoss);
        else this.drawRules();
        this.panelBody.scrollTop = sameTab ? scroll : 0;
    }

    private rankRow(rank: number, name: string, wave: number, self: boolean): HTMLElement {
        return el("div", `sp-rank${self ? " is-self" : ""}${rank <= 3 ? ` is-top is-top-${rank}` : ""}`, { role: "listitem" }, [
            el("span", "sp-rank-place ol-thin", {}, [String(rank)]),
            el("span", "sp-rank-name ol-thin", {}, [name || t("hud.unnamed")]),
            el("span", "sp-rank-wave ol-thin", {}, [st("spiral.startWave", { wave })]),
        ]);
    }

    private drawRanks(): void {
        const { ranks } = this;
        const say = (text: string) => this.panelBody.replaceChildren(el("p", "sp-dock-empty ol-thin", {}, [text]));
        if (!ranks) return say(st(this.ranksState === "failed" ? "spiral.ranksFailed" : "spiral.ranksLoading"));
        if (!ranks.rows.length) return say(st("spiral.ranksEmpty"));
        setText(this.panelNote, st("spiral.ranksTotal", { count: ranks.total }));
        this.panelBody.replaceChildren(el("div", "sp-ranks", { role: "list" }, ranks.rows.map((row) => this.rankRow(row.rank, row.name, row.wave, row.self))));
        if (ranks.rows.some((row) => row.self)) return;
        setShown(this.panelFoot, true);
        this.panelFoot.replaceChildren(ranks.own
            ? this.rankRow(ranks.own.rank, st("spiral.selfTag"), ranks.own.wave, true)
            : el("p", "sp-dock-empty ol-thin", {}, [st("spiral.ranksNone")]));
    }

    private drawDrops(firstBoss: number): void {
        setText(this.panelNote, st("spiral.exclusivePoolCount", { count: SPIRAL_GUNS.filter(({ wave }) => wave <= firstBoss).length, total: SPIRAL_GUNS.length }));
        this.panelBody.replaceChildren(el("div", "sp-drops", {}, SPIRAL_GUNS.map(({ kind, wave }) => el("div", `sp-drop${wave <= firstBoss ? "" : " is-later"}`, {}, [
            createBarrelCell({ kind: kind as WeaponId, rarity: 6 as Rarity, extraClass: "sp-drop-cell" }),
            el("div", "sp-drop-text", {}, [
                el("span", "sp-drop-name ol-thin", {}, [localizeText(WEAPON_BY_ID[kind as WeaponId].name)]),
                el("span", "sp-drop-wave ol-thin", {}, [st("spiral.dropFrom", { wave })]),
            ]),
        ]))));
    }

    private drawRules(): void {
        this.panelBody.replaceChildren(el("div", "sp-rules", {}, (["crew", "fall", "loot", "skip", "foes"] as const).map((id) => el("section", "sp-rule", {}, [
            el("h4", "sp-rule-name ol-thin", {}, [st(`spiral.rule.${id}`)]),
            el("p", "sp-rule-text", {}, [st(`spiral.ruleText.${id}`)]),
        ]))));
    }
}
