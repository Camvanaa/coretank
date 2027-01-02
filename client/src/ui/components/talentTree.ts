import {
    CORE_BY_ID,
    RARITIES,
    computeTankStats,
    type BuildInfoRecord,
    type CoreId,
    type LoadoutWeapon,
    type Rarity,
    type TankComputedStats,
} from "../../../../shared/src";
import {
    talentCost,
    talentDependants,
    talentDescription,
    talentPath,
    talentPointsAtLevel,
    talentTreeNode,
    type TalentTreeNode,
} from "../../../../shared/src/catalog/talentTree";
import { combatMode } from "../../combat";
import { loadoutToPreviewBuild } from "../../hangar/store";
import { localizeText, t } from "../../i18n";
import { el, isTouch, noFocus, setShown, setStyle, setText, toggleClass } from "../arena/dom";
import { ICONS } from "../arena/icons";
import { TankCanvas } from "../arena/tankCanvas";
import { isReducedMotion } from "./alloyFly";
import { rarityTextColor } from "./barrelCell";
import { KeywordSidecar, collectKeywordsFromDom, registerLockableTooltip, setKeywordText } from "./keywordText";
import { getUiRenderContext } from "./renderContext";
import { ARMOR_ICON_SVG, talentLineIcon, talentNodeIcon } from "./talentIcons";
import {
    TALENT_ABOVE_TANK,
    TALENT_BELOW_TANK,
    TALENT_FIRST_COLUMN,
    TALENT_LAST_COLUMN,
    TALENT_NODE_RADIUS,
    TALENT_STEP,
    TALENT_VIEW_WIDTH,
    talentLayout,
    talentPoint,
    type TalentSpot,
} from "./talentLayout";

const HOLD_MS = 250;
const DRAG_PX = 6;
const ASK_MS = 3000;
const NOTICE_MS = 3000;
/** One node of a longer purchase after the other, the whole of it in under half a second. */
const STEP_MS = 45;
const STEPS_MS = 400;
const RECOIL_MS = 150;
const RECOIL_PX = 5.5;
const AIM_STEP_RAD = (2 * Math.PI) / 180;
/** HUD `--u` value at 1366 × 768, where tree scale equals 1. */
const BASE_U = 1366 / 1920;
const PHONE_MIN_NODE = 40;
const TANK_CANVAS_SIZE = 208;
/** How fast the view follows a drag, per millisecond. */
const PAN_RATE = 0.0063;
/** The links and the plate under the tank, darker than the panel by the factor that all rims have. */
const RIM = 0.81;
const LINK_COLOR = "#b14949";
const SPARKS = 40;
const SPARK_MS = 900;

export interface TalentTreeState {
    readonly core: CoreId;
    readonly level: number;
    readonly temper?: number;
    readonly storyPoints?: number;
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
    readonly spot: TalentSpot;
    readonly def: TalentTreeNode;
    readonly root: HTMLButtonElement;
    readonly cost: HTMLElement;
    readonly depth: number;
    /** From the tank, in pixels on the screen. */
    x: number;
    y: number;
    isNear: boolean;
}

/** One of the dots that fly off a talent when it is bought. */
interface Spark {
    readonly x: number;
    readonly y: number;
    readonly vx: number;
    readonly vy: number;
    readonly size: number;
    readonly color: string;
    readonly since: number;
}

interface DragGesture {
    readonly pointerId: number;
    readonly pointerType: string;
    readonly nodeId: string | null;
    readonly startX: number;
    readonly startY: number;
    readonly startPan: number;
    dragging: boolean;
}

// White silhouettes need a darker face than these rarities have
const FACES: Readonly<Record<number, string>> = { 0: "#66d156", 1: "#f0c43a", 5: "#1bbfc6", 7: "#20cc83" };
const faceOf = (rarity: number): string => FACES[rarity] ?? RARITIES[rarity].color;
const dim = (hex: string, factor: number): string =>
    "#" +
    [1, 3, 5]
        .map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * factor).toString(16).padStart(2, "0"))
        .join("");

const tipRarityColor = (rarity: Rarity): string =>
    rarity === 4 ? "#ff6b6b" : rarity === 6 ? "#ff6ea3" : rarityTextColor(rarity);

/** Out of reach, and what every other talent that is not lit is mixed with. */
const GREY = "#777777";
const mix = (hex: string, share: number): string =>
    "#" +
    [1, 3, 5]
        .map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * share + 0x77 * (1 - share)).toString(16).padStart(2, "0"))
        .join("");

/** As short as in florr.io: 1967 is 1.97k. */
const short = (n: number): string => (n < 1000 ? String(Math.round(n)) : `${Number((n / 1000).toPrecision(3))}k`);

/** The five values of the tank beside it, each with the icon of the talents that change it. */
const STATS: readonly { readonly label: Parameters<typeof t>[0]; readonly icon: string; readonly read: (tank: TankComputedStats) => number; readonly show?: (value: number) => string }[] = [
    { label: "tree.statHealth", icon: talentLineIcon("health"), read: (tank) => tank.maxHealth },
    { label: "tree.statDefense", icon: ARMOR_ICON_SVG, read: (tank) => tank.baseDefensePoints },
    { label: "tree.statRegen", icon: talentLineIcon("regeneration"), read: (tank) => tank.regenPerSec, show: (value) => value.toFixed(value < 10 ? 2 : 1) },
    { label: "tree.statRamming", icon: talentLineIcon("ramming"), read: (tank) => tank.bodyDamage },
    { label: "tree.statSpeed", icon: talentLineIcon("movement"), read: (tank) => tank.maxSpeedPerSec },
];

const points = (n: number): string => (n === 1 ? t("tree.costOne") : t("tree.cost", { n }));

const iconSpan = (html: string): HTMLElement => {
    const node = el("span", "tt-icon", { "aria-hidden": "true" });
    node.innerHTML = html;
    return node;
};

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

function spotDepth(spot: TalentSpot, byId: ReadonlyMap<string, TalentSpot>): number {
    let depth = 1;
    let cur = spot.from;
    while (cur && depth < 16) {
        depth++;
        cur = byId.get(cur)?.from ?? null;
    }
    return depth;
}

/**
 * The talent tree (docs/plan/11-talents.md), built like the one of florr.io: an arch that turns around the player's tank.
 * Holding a node buys it with all missing prerequisites; holding an owned node gives it back with its dependants.
 */
export class TalentTree {
    public readonly root: HTMLElement;
    private readonly nodes = new Map<string, NodeView>();
    private readonly picture = new TankCanvas(getUiRenderContext().sprites);

    private readonly free = el("b", "tt-free ol");
    private readonly freeLabel = el("span", "tt-free-label ol-thin");
    private readonly freeSource = el("span", "tt-free-source ol-thin", { hidden: true });
    private readonly pointsBox: HTMLElement;
    private readonly closeBtn: HTMLButtonElement | null;
    private readonly resetButton: HTMLButtonElement;

    /** The links and the plate under the tank, below the nodes; the sparks of a purchase above them. */
    private readonly linksEl = el("canvas", "tt-links", { "aria-hidden": "true" });
    private readonly sparksEl = el("canvas", "tt-sparks", { "aria-hidden": "true", hidden: true });
    private readonly nodesHost = el("div", "tt-nodes");
    private readonly tankWrap = el("div", "tt-tank-wrap", { "aria-hidden": "true" }, [this.picture.el]);
    private readonly stats = STATS.map(({ icon }) => ({
        name: el("dt", "tt-stat-name", {}, [iconSpan(icon)]),
        was: el("span", "tt-was"),
        now: el("b"),
    }));
    private readonly statsEl = el(
        "dl",
        "tt-stats ol-thin",
        {},
        this.stats.map(({ name, was, now }) => el("div", "tt-stat", {}, [name, el("dd", "", {}, [was, now])]))
    );
    private readonly world = el("div", "tt-world", {}, [this.linksEl, this.tankWrap, this.nodesHost, this.sparksEl, this.statsEl]);
    private readonly view = el("div", "tt-view", {}, [this.world]);
    private readonly noticeEl = el("div", "tt-notice ol-thin", { role: "status", "aria-live": "polite", hidden: true });

    private readonly tipName = el("strong", "tt-tip-name ol-thin");
    private readonly tipRarity = el("span", "tt-tip-rarity");
    private readonly tipDesc = el("p", "tt-tip-desc");
    private readonly tipPrice = el("span", "tt-tip-price ol-thin");
    private readonly tipAct = el("span", "tt-tip-act ol-thin");
    private readonly tip = el("div", "tt-tip", { role: "tooltip", hidden: true }, [
        el("header", "tt-tip-head", {}, [this.tipName, this.tipRarity]),
        this.tipDesc,
        el("div", "tt-tip-foot", {}, [this.tipPrice, this.tipAct]),
    ]);
    private readonly tipSidecar = new KeywordSidecar();
    private unpointTimer = 0;
    private pinnedId: string | null = null;

    private state: TalentTreeState = { core: "tick", level: 1, owned: [], weapons: [] };
    private drawnCore: CoreId | null = null;
    private tankBuildKey = "";
    private tankBuild: BuildInfoRecord | null = null;
    private tankAngle = -Math.PI / 2;
    private drawnAngle = NaN;
    private pointerX = 0;
    private pointerY = 0;
    private hasPointer = false;
    private aimRaf = 0;
    private recoilAnim: Animation | null = null;

    private scale = 1;
    private viewW = 0;
    private viewH = 0;
    /** From the top of the view to the tank. */
    private tankY = 0;
    /** The column in the middle of the view, and the one it is on its way to. */
    private pan = TALENT_FIRST_COLUMN;
    private panTo = TALENT_FIRST_COLUMN;
    private wasOpen = false;
    private frame = 0;
    private lastFrame = 0;
    private sparks: Spark[] = [];

    private target: string | null = null;
    private touchTarget: string | null = null;
    /** Where the arrow keys are; null until one is used. */
    private cursor: string | null = null;
    private holdTimer = 0;
    private held: string | null = null;
    private gesture: DragGesture | null = null;
    private askTimer = 0;
    private noticeTimer = 0;

    private readonly onWinMove = (e: PointerEvent) => this.handlePointerMove(e);
    private readonly onWinUp = (e: PointerEvent) => this.handlePointerUp(e, false);
    private readonly onWinCancel = (e: PointerEvent) => this.handlePointerUp(e, true);
    private readonly onTrackAim = (e: PointerEvent) => this.handleAimPointer(e);

    public constructor(private readonly actions: TalentTreeActions) {
        this.resetButton = this.button("tt-btn tt-reset", () => this.reset());
        this.closeBtn = actions.close ? this.button("tt-btn tt-close", () => actions.close!(), [iconSpan(ICONS.close)]) : null;

        this.pointsBox = el("div", "tt-points ol", {}, [
            this.free,
            el("div", "tt-points-meta", {}, [this.freeLabel, this.freeSource]),
        ]);
        const headActions = el("div", "tt-head-actions", {}, [
            this.resetButton,
            ...(this.closeBtn ? [this.closeBtn] : []),
        ]);
        const head = el("header", "tt-head", {}, [this.pointsBox, headActions]);
        head.addEventListener("pointerdown", (e) => {
            if (e.pointerType === "touch" && this.touchTarget) {
                this.touchTarget = null;
                this.point(null);
            }
        });

        const stage = el("div", "tt-stage", {}, [
            this.view,
            this.noticeEl,
        ]);

        this.root = el("div", "tt", {}, [head, stage, this.tip, this.tipSidecar.root]);
        this.tipSidecar.setHoverHooks(
            () => this.cancelUnpoint(),
            () => {
                if (!this.pinnedId) this.scheduleUnpoint();
            },
        );
        this.tipSidecar.root.addEventListener("kw-cascade-closed", () => {
            if (!this.pinnedId && !this.tipSidecar.isHovered) this.scheduleUnpoint(80);
        });
        registerLockableTooltip({
            isVisible: () => this.isVisible() && !this.tip.hidden,
            isPinned: () => this.pinnedId !== null,
            togglePin: () => {
                if (this.pinnedId) {
                    this.pinnedId = null;
                    this.point(null);
                } else if (this.target && !this.tip.hidden) {
                    this.pinnedId = this.target;
                    this.renderTooltip();
                }
            },
            unpin: () => {
                this.pinnedId = null;
                this.point(null);
            },
            contains: (target) => {
                if (!(target instanceof Node)) return false;
                const pinnedNode = this.pinnedId ? this.nodes.get(this.pinnedId)?.root : null;
                return this.tip.contains(target) || this.tipSidecar.root.contains(target) || Boolean(pinnedNode && pinnedNode.contains(target));
            },
        });

        this.bindViewport();
        this.applyLocale();
    }

    // What the owner calls

    public update(state: TalentTreeState): void {
        const before = this.state;
        const sameCore = this.drawnCore === state.core;
        this.state = { ...state, owned: [...state.owned], weapons: [...state.weapons] };
        if (!sameCore) this.buildTree(state.core);

        const fresh = sameCore ? state.owned.filter((id) => !before.owned.includes(id)) : [];
        if (fresh.length > 1) {
            fresh.sort((a, b) => (this.nodes.get(a)?.depth ?? 0) - (this.nodes.get(b)?.depth ?? 0));
        }
        const step = Math.min(STEP_MS, STEPS_MS / Math.max(1, fresh.length));
        for (const [id, { root }] of this.nodes) {
            const turn = fresh.indexOf(id);
            toggleClass(root, "is-new", turn >= 0);
            setStyle(root, "--wait", `${turn < 0 ? 0 : Math.round(turn * step)}ms`);
        }

        this.syncTankBuild();
        this.render();
        this.syncLayout();
        if (fresh.length > 0) {
            this.fireRecoil();
            fresh.forEach((id, i) => this.burst(id, i * step));
        }
    }

    public applyLocale(): void {
        setText(this.freeLabel, t("tree.points"));
        STATS.forEach(({ label }, i) => {
            this.stats[i].name.title = t(label);
            this.stats[i].name.setAttribute("aria-label", t(label));
        });
        if (this.closeBtn) {
            this.closeBtn.title = t("tree.close");
            this.closeBtn.setAttribute("aria-label", t("tree.close"));
        }
        this.stopAsking();
        this.render();
    }

    /** Shows a sentence at the bottom centre for 3 s, for example why the server refused. */
    public say(text: string): void {
        setText(this.noticeEl, text);
        setShown(this.noticeEl, text !== "");
        window.clearTimeout(this.noticeTimer);
        if (!text) return;
        this.noticeTimer = window.setTimeout(() => {
            setShown(this.noticeEl, false);
            setText(this.noticeEl, "");
        }, NOTICE_MS);
    }

    /** Arrows walk to the nearest node in that direction, Enter held buys/returns, Escape closes. */
    public handleKey(e: KeyboardEvent): boolean {
        if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return false;
        if (e.type === "keyup") {
            if (e.key !== "Enter" || this.held === null) return false;
            this.cancelHold();
            return true;
        }
        if (e.key === "Escape") {
            if (this.actions.close) {
                this.actions.close();
                return true;
            }
            return false;
        }
        const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        if (direction) {
            this.moveCursor(direction[0], direction[1]);
            return true;
        }
        if (e.key === "Enter" && this.cursor) {
            if (!e.repeat) this.startHold(this.cursor);
            return true;
        }
        return false;
    }

    // Building

    private button(className: string, run: () => void, children: (Node | string)[] = []): HTMLButtonElement {
        const node = el("button", className, { type: "button" }, children);
        noFocus(node);
        node.addEventListener("click", (e) => {
            e.stopPropagation();
            run();
        });
        return node;
    }

    private bindViewport(): void {
        this.view.addEventListener("pointerdown", (e) => this.handlePointerDown(e));
        this.view.addEventListener("wheel", (e) => this.handleWheel(e), { passive: false });
        this.view.addEventListener("scroll", () => {
            if (this.view.scrollLeft) this.view.scrollLeft = 0;
            if (this.view.scrollTop) this.view.scrollTop = 0;
        });

        if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
            window.addEventListener("pointermove", this.onTrackAim, { passive: true });
            window.addEventListener(
                "pointerdown",
                (e) => {
                    if (
                        e.pointerType === "touch" &&
                        this.touchTarget &&
                        typeof Node !== "undefined" &&
                        e.target instanceof Node &&
                        !this.root.contains(e.target)
                    ) {
                        this.touchTarget = null;
                        this.point(null);
                    }
                },
                { passive: true }
            );
        }
        if (typeof ResizeObserver !== "undefined") {
            const ro = new ResizeObserver(() => this.syncLayout());
            ro.observe(this.view);
        }
    }

    private buildTree(core: CoreId): void {
        this.cancelHold();
        this.nodes.clear();
        const spots = talentLayout(core);
        const byId = new Map(spots.map((s) => [s.def.id, s]));
        const nodeEls: HTMLElement[] = [];
        for (const spot of spots) {
            const { def } = spot;
            const cost = el("b", "tt-cost ol-thin", { "aria-hidden": "true" });
            const btn = el(
                "button",
                `tt-node is-${def.kind}`,
                { type: "button", tabindex: -1, "data-node": def.id },
                [el("span", "tt-face", { "aria-hidden": "true" }, [iconSpan(talentNodeIcon(def))]), cost]
            );
            noFocus(btn);

            btn.addEventListener("pointerenter", (e) => {
                if (e.pointerType === "mouse" && !this.gesture?.dragging && !this.pinnedId) {
                    this.cancelUnpoint();
                    this.point(def.id);
                }
            });
            btn.addEventListener("pointerleave", (e) => {
                if (e.pointerType === "mouse" && !this.gesture?.dragging) {
                    if (this.held === def.id) this.cancelHold();
                    if (!this.pinnedId) this.point(null);
                }
            });
            btn.addEventListener("contextmenu", (e) => {
                e.preventDefault();
                if (isTouch()) return;
                if (this.pinnedId === def.id) {
                    this.pinnedId = null;
                    this.point(null);
                } else {
                    this.pinnedId = def.id;
                    this.point(def.id);
                }
            });
            // Screen readers activate a button without a pointer (detail === 0)
            btn.addEventListener("click", (e) => {
                if (e.detail === 0) this.completeHold(def.id);
            });

            this.nodes.set(def.id, {
                spot,
                def,
                root: btn,
                cost,
                depth: spotDepth(spot, byId),
                x: 0,
                y: 0,
                isNear: true,
            });
            nodeEls.push(btn);
        }
        this.nodesHost.replaceChildren(...nodeEls);

        this.drawnCore = core;
        this.sparks = [];
        this.cursor = null;
        this.target = null;
        this.touchTarget = null;
    }

    // Sizing, pan, and drag

    private isVisible(): boolean {
        if (this.root.isConnected === false) return false;
        if (this.view.clientWidth <= 0 || this.view.clientHeight <= 0) return false;
        if (typeof getComputedStyle === "function" && getComputedStyle(this.root).visibility === "hidden") return false;
        return true;
    }

    private readUiScale(): number {
        if (typeof getComputedStyle === "function") {
            const raw = getComputedStyle(this.root).getPropertyValue("--u").trim();
            const u = parseFloat(raw);
            if (Number.isFinite(u) && u > 0) return u / BASE_U;
        }
        return 1;
    }

    private isPhoneViewport(): boolean {
        const w = typeof window !== "undefined" ? window.innerWidth || 1366 : 1366;
        const h = typeof window !== "undefined" ? window.innerHeight || 768 : 768;
        return w <= 600 || (isTouch() && h <= 520) || (h <= 520 && w <= 900);
    }

    private syncLayout(): void {
        const viewW = this.view.clientWidth;
        const viewH = this.view.clientHeight;
        if (viewW <= 0 || viewH <= 0) {
            this.wasOpen = false;
            return;
        }
        // The whole height always shows; on phones a node stays large enough for a finger
        const fit = Math.min(viewH / (TALENT_ABOVE_TANK + TALENT_BELOW_TANK), viewW / TALENT_VIEW_WIDTH);
        const least = this.isPhoneViewport() ? PHONE_MIN_NODE / (2 * TALENT_NODE_RADIUS) : 0;
        const scale = Math.max(least, Math.min(this.readUiScale(), fit));
        const changed = viewW !== this.viewW || viewH !== this.viewH || Math.abs(scale - this.scale) > 0.001;
        this.viewW = viewW;
        this.viewH = viewH;
        this.scale = scale;
        if (!this.wasOpen) {
            this.wasOpen = true;
            this.pan = this.panTo = TALENT_FIRST_COLUMN;
        }
        if (changed) {
            setStyle(this.world, "--s", scale.toFixed(4));
            setStyle(this.world, "left", `${(viewW / 2).toFixed(1)}px`);
            // What the arch does not need is shared between above and below
            this.tankY = (viewH + (TALENT_ABOVE_TANK - TALENT_BELOW_TANK) * scale) / 2;
            setStyle(this.world, "top", `${this.tankY.toFixed(1)}px`);
        }
        this.drawTank(changed);
        this.place();
    }

    private turnTo(column: number): void {
        this.panTo = clamp(column, 0, TALENT_LAST_COLUMN);
        this.animate();
    }

    /** Runs while the arch turns or sparks fly. */
    private animate(): void {
        if (typeof requestAnimationFrame !== "function") {
            this.pan = this.panTo;
            return this.place();
        }
        if (this.frame) return;
        this.lastFrame = performance.now();
        this.frame = requestAnimationFrame(this.step);
    }

    private readonly step = (now: number): void => {
        this.frame = 0;
        if (!this.isVisible()) {
            this.pan = this.panTo;
            this.sparks = [];
            return;
        }
        const left = this.panTo - this.pan;
        if (left !== 0) {
            // Without motion it jumps there, but here, where the nodes are moved with it
            this.pan = isReducedMotion() || Math.abs(left) < 0.002 ? this.panTo : this.pan + left * (1 - Math.exp(-PAN_RATE * Math.max(0, now - this.lastFrame)));
            this.place();
        }
        this.lastFrame = now;
        this.drawSparks(now);
        if (this.pan !== this.panTo || this.sparks.length) this.frame = requestAnimationFrame(this.step);
    };

    /** Puts the nodes and the links where they belong at the present turn of the arch. */
    private place(): void {
        const { scale, viewW, viewH, tankY, pan } = this;
        if (viewW <= 0) return;
        const edge = (TALENT_NODE_RADIUS + 14) * scale;
        for (const view of this.nodes.values()) {
            const { x, y } = talentPoint(view.spot, pan);
            view.x = x * scale;
            view.y = y * scale;
            const isNear = Math.abs(view.x) < viewW / 2 + edge && view.y < viewH - tankY + edge;
            if (isNear) setStyle(view.root, "transform", `translate(${view.x.toFixed(1)}px, ${view.y.toFixed(1)}px)`);
            if (isNear !== view.isNear) {
                view.isNear = isNear;
                setStyle(view.root, "visibility", isNear ? "" : "hidden");
            }
        }
        this.drawLinks();
        if (this.target) this.positionTooltip(this.target);
    }

    private canvas(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
        const { viewW, viewH, tankY, scale } = this, dpr = Math.min(3, window.devicePixelRatio || 1);
        const w = Math.round(viewW * dpr), h = Math.round(viewH * dpr), ctx = canvas.getContext("2d")!;
        if (canvas.width !== w) canvas.width = w;
        if (canvas.height !== h) canvas.height = h;
        setStyle(canvas, "width", `${viewW}px`);
        setStyle(canvas, "height", `${viewH}px`);
        setStyle(canvas, "left", `${(-viewW / 2).toFixed(1)}px`);
        setStyle(canvas, "top", `${(-tankY).toFixed(1)}px`);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, w, h);
        ctx.setTransform(dpr * scale, 0, 0, dpr * scale, (viewW / 2) * dpr, tankY * dpr);
        return ctx;
    }

    /** One colour for all: a whole line to a talent that is lit, a dotted one to the others. */
    private drawLinks(): void {
        const ctx = this.canvas(this.linksEl), has = new Set(this.state.owned);
        ctx.strokeStyle = ctx.fillStyle = LINK_COLOR;
        ctx.lineWidth = 8;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.arc(0, 0, 20, 0, Math.PI * 2);
        ctx.fill();
        for (const isLit of [false, true]) {
            ctx.setLineDash(isLit ? [] : [10, 10]);
            ctx.beginPath();
            for (const [id, { spot }] of this.nodes) {
                if (has.has(id) !== isLit) continue;
                const to = talentPoint(spot, this.pan), parent = spot.from ? this.nodes.get(spot.from) : undefined;
                const from = parent ? talentPoint(parent.spot, this.pan) : { x: 0, y: 0 };
                const dx = to.x - from.x, dy = to.y - from.y, far = Math.hypot(dx, dy) || 1, ux = (dx / far) * 10, uy = (dy / far) * 10;
                ctx.moveTo(from.x + ux, from.y + uy);
                ctx.lineTo(to.x - ux, to.y - uy);
            }
            ctx.stroke();
        }
        ctx.setLineDash([]);
    }

    private burst(id: string, wait: number): void {
        const view = this.nodes.get(id);
        if (!view || isReducedMotion() || !this.isVisible()) return;
        const { x, y } = talentPoint(view.spot, this.pan), color = faceOf(view.def.rarity), since = performance.now() + wait;
        for (let i = 0; i < SPARKS; i++) {
            this.sparks.push({ x, y, color, since, vx: Math.random() - 0.5, vy: Math.random() * 0.7 - 0.5, size: 3 + Math.random() * 3 });
        }
        this.animate();
    }

    private drawSparks(now: number): void {
        const before = this.sparks.length;
        if (!before) return;
        this.sparks = this.sparks.filter(({ since }) => now - since < SPARK_MS);
        setShown(this.sparksEl, this.sparks.length > 0);
        const ctx = this.canvas(this.sparksEl);
        for (const { x, y, vx, vy, size, color, since } of this.sparks) {
            const age = now - since;
            if (age < 0) continue;
            ctx.globalAlpha = 1 - age / SPARK_MS;
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(x + vx * age, y + vy * age + 0.0005 * age * age, size, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.globalAlpha = 1;
    }

    private handleWheel(e: WheelEvent): void {
        const by = e.deltaX || e.deltaY;
        if (!by) return;
        e.preventDefault();
        this.turnTo(this.panTo + (by * (e.deltaMode === 1 ? 28 : e.deltaMode === 2 ? 400 : 1)) / (TALENT_STEP * this.scale));
    }

    private handlePointerDown(e: PointerEvent): void {
        if (e.button !== 0) return;
        const hit =
            typeof Element !== "undefined" && e.target instanceof Element
                ? e.target.closest<HTMLButtonElement>(".tt-node")
                : null;
        const nodeId = hit?.dataset.node ?? null;
        if (hit && hit.hasPointerCapture?.(e.pointerId)) hit.releasePointerCapture(e.pointerId);

        this.gesture = {
            pointerId: e.pointerId,
            pointerType: e.pointerType,
            nodeId,
            startX: e.clientX,
            startY: e.clientY,
            startPan: this.panTo,
            dragging: false,
        };
        if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
            window.addEventListener("pointermove", this.onWinMove);
            window.addEventListener("pointerup", this.onWinUp);
            window.addEventListener("pointercancel", this.onWinCancel);
        }

        if (nodeId) {
            this.moveTo(null);
            if (e.pointerType === "touch") this.touchTarget = nodeId;
            this.point(nodeId);
            this.startHold(nodeId);
        }
    }

    private handlePointerMove(e: PointerEvent): void {
        const g = this.gesture;
        if (!g || e.pointerId !== g.pointerId) return;
        const dx = e.clientX - g.startX;
        const dy = e.clientY - g.startY;
        if (!g.dragging && Math.hypot(dx, dy) > DRAG_PX) {
            g.dragging = true;
            this.cancelHold();
            this.view.classList.add("is-dragging");
            this.touchTarget = null;
            if (this.target) {
                this.target = null;
                this.renderPreview();
                this.renderTooltip();
            }
            try {
                this.view.setPointerCapture?.(e.pointerId);
            } catch {}
        }
        if (g.dragging) {
            this.turnTo(g.startPan - dx / (TALENT_STEP * this.scale));
        }
    }

    private handlePointerUp(e: PointerEvent, cancelled: boolean): void {
        const g = this.gesture;
        if (!g || e.pointerId !== g.pointerId) return;
        this.gesture = null;
        if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
            window.removeEventListener("pointermove", this.onWinMove);
            window.removeEventListener("pointerup", this.onWinUp);
            window.removeEventListener("pointercancel", this.onWinCancel);
        }
        this.view.classList.remove("is-dragging");
        try {
            if (this.view.hasPointerCapture?.(e.pointerId)) this.view.releasePointerCapture(e.pointerId);
        } catch {}

        this.cancelHold();
        if (cancelled) return;

        if (g.dragging) {
            if (this.target) this.positionTooltip(this.target);
            return;
        }
        // Short click/tap: never buys; on touch opens tooltip on a node or closes it elsewhere
        if (g.pointerType === "touch") {
            if (g.nodeId) {
                this.touchTarget = g.nodeId;
                this.point(g.nodeId);
            } else if (this.touchTarget) {
                this.touchTarget = null;
                this.point(null);
            }
        }
    }

    // Tank preview aiming and firing recoil

    private syncTankBuild(): void {
        const { core, weapons } = this.state;
        const key = `${core}|${weapons.map((w) => `${w.kind}:${w.rarity}:${w.mount ?? ""}:${w.aim ?? ""}`).join(",")}`;
        if (key === this.tankBuildKey) return;
        this.tankBuildKey = key;
        const coreIdx = Math.max(0, Object.keys(CORE_BY_ID).indexOf(core));
        this.tankBuild = loadoutToPreviewBuild({ core, weapons: [...weapons] }, -9200 - coreIdx);
        this.drawTank(true);
    }

    private handleAimPointer(e: PointerEvent): void {
        if (e.pointerType === "touch" || !this.wasOpen || !this.root.isConnected) return;
        if (!this.isVisible()) return;
        this.pointerX = e.clientX;
        this.pointerY = e.clientY;
        this.hasPointer = true;
        if (this.aimRaf || typeof requestAnimationFrame !== "function") return;
        this.aimRaf = requestAnimationFrame(() => {
            this.aimRaf = 0;
            this.updateTankAim();
        });
    }

    private updateTankAim(): void {
        if (!this.hasPointer || !this.isVisible()) return;
        const rect = this.tankWrap.getBoundingClientRect();
        if (!rect.width) return;
        const cx = rect.left + rect.width * 0.5;
        const cy = rect.top + rect.height * 0.5;
        const nextAngle = Math.atan2(this.pointerY - cy, this.pointerX - cx);
        const diff = Math.abs(Math.atan2(Math.sin(nextAngle - this.tankAngle), Math.cos(nextAngle - this.tankAngle)));
        if (diff > AIM_STEP_RAD) {
            this.tankAngle = nextAngle;
            this.drawTank(false);
        }
    }

    private drawTank(force: boolean): void {
        if (!this.tankBuild || !this.isVisible()) return;
        if (!force && Number.isFinite(this.drawnAngle)) {
            const diff = Math.abs(Math.atan2(Math.sin(this.tankAngle - this.drawnAngle), Math.cos(this.tankAngle - this.drawnAngle)));
            if (diff <= AIM_STEP_RAD) return;
        }
        this.drawnAngle = this.tankAngle;
        const { palette } = getUiRenderContext();
        const sizeMul = CORE_BY_ID[this.state.core]?.sizeMul ?? 1;
        const zoom = 0.9 / Math.max(1, sizeMul);
        const dpr = Math.min(3, (window.devicePixelRatio || 1) * Math.max(1, this.scale));
        this.picture.draw(
            this.tankBuild,
            palette,
            TANK_CANVAS_SIZE,
            dpr,
            zoom,
            this.tankAngle,
            0.5,
            false,
            TANK_CANVAS_SIZE,
            undefined,
            TANK_CANVAS_SIZE * 0.5 - 3
        );
    }

    private fireRecoil(): void {
        if (isReducedMotion() || !this.isVisible() || typeof this.tankWrap.animate !== "function") return;
        const rx = -Math.cos(this.tankAngle) * RECOIL_PX;
        const ry = -Math.sin(this.tankAngle) * RECOIL_PX;
        this.recoilAnim?.cancel();
        this.recoilAnim = this.tankWrap.animate(
            [
                { transform: "translate(-50%, -50%)" },
                { transform: `translate(calc(-50% + ${rx.toFixed(1)}px), calc(-50% + ${ry.toFixed(1)}px))`, offset: 0.24 },
                { transform: "translate(-50%, -50%)" },
            ],
            { duration: RECOIL_MS, easing: "cubic-bezier(.22, .85, .36, 1)" }
        );
    }

    // Rendering nodes, links, stats, and tooltip

    private freePoints(): number {
        return talentPointsAtLevel(this.state.level, this.state.storyPoints) - talentCost(this.state.owned);
    }

    private render(): void {
        const { owned } = this.state;
        const free = this.freePoints();
        const has = new Set(owned);

        for (const [id, { def, root, cost }] of this.nodes) {
            const isOwned = has.has(id);
            const path = isOwned ? [] : talentPath(owned, id);
            const total = isOwned ? def.cost : talentCost(path);
            const can = !isOwned && total <= free;
            const ready = can && def.requires.every((r) => has.has(r));
            const base = faceOf(def.rarity);
            const face = isOwned ? base : can ? mix(base, 0.3) : GREY;

            setStyle(root, "--face", face);
            setStyle(root, "--bd", dim(face, RIM));
            toggleClass(root, "is-owned", isOwned);
            toggleClass(root, "is-can", can);
            toggleClass(root, "is-ready", ready);
            toggleClass(root, "is-locked", !isOwned && !can);

            setText(cost, isOwned ? "" : String(total));
            setShown(cost, !isOwned);

            root.setAttribute("aria-pressed", String(isOwned));
            const stateLabel = t(isOwned ? "tree.owned" : can ? "tree.ready" : "tree.locked");
            const desc = talentDescription(def, CORE_BY_ID[this.state.core], this.state.level, combatMode, this.state.weapons);
            root.setAttribute("aria-label", [localizeText(def.name), localizeText(desc), points(total), stateLabel].join(" · "));
        }

        setText(this.free, String(free));
        const story = this.state.storyPoints ?? 0;
        setShown(this.freeSource, story > 0);
        if (story > 0) {
            const sourceText = t("tree.pointsSource", { level: talentPointsAtLevel(this.state.level, 0), story });
            setText(this.freeSource, sourceText);
            this.pointsBox.title = sourceText;
        } else {
            this.pointsBox.removeAttribute("title");
        }
        toggleClass(this.resetButton, "is-idle", owned.length === 0);
        if (!this.askTimer) setText(this.resetButton, t("tree.reset"));
        this.renderPreview();
        this.renderTooltip();
    }

    /** Highlights the whole path that would be bought, or every owned dependant that would be returned. */
    private renderPreview(): void {
        const { target } = this;
        const { owned } = this.state;
        let path: string[] = [];
        let lose: string[] = [];
        if (target && this.nodes.has(target)) {
            if (!owned.includes(target)) path = talentPath(owned, target);
            else lose = talentDependants(owned, target);
        }
        const loseSet = new Set(lose);
        const canBuy = talentCost(path) <= this.freePoints();

        for (const [id, { root }] of this.nodes) {
            // The pointed talent is larger anyway; the rims tell what else would change with it
            toggleClass(root, "is-path", canBuy && path.length > 1 && path.includes(id));
            toggleClass(root, "is-lost", lose.length > 1 && loseSet.has(id));
            toggleClass(root, "is-cursor", id === this.cursor);
            toggleClass(root, "is-target", id === target);
        }

        this.renderStats(path.length ? [...owned, ...path] : lose.length ? owned.filter((id) => !loseSet.has(id)) : owned);
    }

    /** The five values now, and "old → new" while pointing at a node. */
    private renderStats(next: readonly string[]): void {
        const { core, level, temper, owned, weapons } = this.state;
        const [before, after] = [owned, next].map((talents) =>
            computeTankStats(core, weapons, talents, level, combatMode, false, temper ?? 0)
        );
        STATS.forEach(({ read, show = short }, i) => {
            const { was, now } = this.stats[i];
            const from = read(before);
            const to = read(after);
            const isSame = show(from) === show(to);
            setText(was, isSame ? "" : `${show(from)} → `);
            setText(now, show(to));
            toggleClass(now, "is-up", !isSame && to > from);
            toggleClass(now, "is-down", !isSame && to < from);
        });
    }

    private renderTooltip(): void {
        const id = this.target;
        if (!id || !this.nodes.has(id) || this.gesture?.dragging) {
            setShown(this.tip, false);
            this.tipSidecar.hide();
            return;
        }
        const node = talentTreeNode(id);
        if (!node) {
            setShown(this.tip, false);
            this.tipSidecar.hide();
            return;
        }
        const { owned } = this.state;
        const free = this.freePoints();
        const isOwned = owned.includes(id);

        setText(this.tipName, localizeText(node.name));
        setText(this.tipRarity, localizeText(RARITIES[node.rarity].name));
        setStyle(this.tipRarity, "color", tipRarityColor(node.rarity as Rarity));
        setKeywordText(this.tipDesc, localizeText(talentDescription(node, CORE_BY_ID[this.state.core], this.state.level, combatMode, this.state.weapons)));

        if (isOwned) {
            const back = talentDependants(owned, id);
            setText(this.tipPrice, points(talentCost(back)));
            toggleClass(this.tipPrice, "is-short", false);
            setText(this.tipAct, t("tree.holdReturn"));
            setShown(this.tipAct, true);
            toggleClass(this.tipAct, "is-return", true);
        } else {
            const total = talentCost(talentPath(owned, id));
            const short = total - free;
            if (short > 0) {
                setText(this.tipPrice, t("tree.shortBy", { n: short }));
                toggleClass(this.tipPrice, "is-short", true);
                setText(this.tipAct, "");
                setShown(this.tipAct, false);
            } else {
                setText(this.tipPrice, points(total));
                toggleClass(this.tipPrice, "is-short", false);
                setText(this.tipAct, t("tree.holdBuy"));
                setShown(this.tipAct, true);
                toggleClass(this.tipAct, "is-return", false);
            }
        }

        setShown(this.tip, true);
        toggleClass(this.tip, "is-pinned", this.pinnedId === id);
        this.positionTooltip(id);
        this.tipSidecar.setPinned(this.pinnedId === id);
    }

    private clipBounds(): { left: number; top: number; right: number; bottom: number } {
        const vw = typeof window !== "undefined" ? window.innerWidth || 1366 : 1366;
        const vh = typeof window !== "undefined" ? window.innerHeight || 768 : 768;
        let left = 8;
        let top = 8;
        let right = vw - 8;
        let bottom = vh - 8;
        if (typeof getComputedStyle !== "function") return { left, top, right, bottom };

        for (let el = this.root.parentElement; el && el !== document.body; el = el.parentElement) {
            const cs = getComputedStyle(el);
            const clipX = cs.overflowX !== "visible";
            const clipY = cs.overflowY !== "visible";
            if (!clipX && !clipY) continue;
            const r = el.getBoundingClientRect();
            if (r.width <= 0 || r.height <= 0) continue;
            if (clipX) {
                left = Math.max(left, r.left + 6);
                right = Math.min(right, r.right - 6);
            }
            if (clipY) {
                top = Math.max(top, r.top + 6);
                bottom = Math.min(bottom, r.bottom - 6);
            }
        }
        return { left, top, right: Math.max(left + 60, right), bottom: Math.max(top + 40, bottom) };
    }

    private positionTooltip(id: string): void {
        const view = this.nodes.get(id);
        if (!view || this.tip.hidden) return;
        const rootRect = this.root.getBoundingClientRect();
        const nodeRect = view.root.getBoundingClientRect();
        const tipRect = this.tip.getBoundingClientRect();
        if (!rootRect.width || !nodeRect.width || !tipRect.width) return;

        const bounds = this.clipBounds();
        const tw = tipRect.width;
        const th = tipRect.height;
        const gap = 10;

        const candidates: readonly (readonly [number, number])[] =
            this.touchTarget === id
                ? [
                      [clamp(nodeRect.left + nodeRect.width / 2 - tw / 2, bounds.left, bounds.right - tw), nodeRect.top - gap - th],
                      [nodeRect.right + gap, clamp(nodeRect.top + nodeRect.height / 2 - th / 2, bounds.top, bounds.bottom - th)],
                      [nodeRect.left - gap - tw, clamp(nodeRect.top + nodeRect.height / 2 - th / 2, bounds.top, bounds.bottom - th)],
                      [clamp(nodeRect.left + nodeRect.width / 2 - tw / 2, bounds.left, bounds.right - tw), nodeRect.bottom + gap],
                  ]
                : [
                      [nodeRect.right + gap, clamp(nodeRect.top + nodeRect.height / 2 - th / 2, bounds.top, bounds.bottom - th)],
                      [nodeRect.left - gap - tw, clamp(nodeRect.top + nodeRect.height / 2 - th / 2, bounds.top, bounds.bottom - th)],
                      [clamp(nodeRect.left + nodeRect.width / 2 - tw / 2, bounds.left, bounds.right - tw), nodeRect.top - gap - th],
                      [clamp(nodeRect.left + nodeRect.width / 2 - tw / 2, bounds.left, bounds.right - tw), nodeRect.bottom + gap],
                  ];

        const fits = (x: number, y: number): boolean =>
            x >= bounds.left - 0.5 &&
            x + tw <= bounds.right + 0.5 &&
            y >= bounds.top - 0.5 &&
            y + th <= bounds.bottom + 0.5;
        const overlapsNode = (x: number, y: number): boolean =>
            x < nodeRect.right + 2 && x + tw > nodeRect.left - 2 && y < nodeRect.bottom + 2 && y + th > nodeRect.top - 2;

        // If this tooltip has a companion keyword sidecar on desktop, prefer the horizontal side of the node
        // that can fit BOTH main tip and sidecar cleanly side-by-side without ever covering the hovered node.
        const isSheet = this.touchTarget === id;
        const hasKeywords = !isSheet && collectKeywordsFromDom(this.tip).length > 0;
        const estSideW = 248;
        let orderedCandidates = candidates;
        if (hasKeywords) {
            const rightSideFitsPair = nodeRect.right + gap + tw + 8 + estSideW <= bounds.right;
            const leftSideFitsPair = nodeRect.left - gap - tw - 8 - estSideW >= bounds.left;
            if (!rightSideFitsPair && leftSideFitsPair) {
                orderedCandidates = [candidates[1], candidates[0], candidates[2], candidates[3]];
            }
        }

        let chosen = orderedCandidates.find(([x, y]) => fits(x, y) && !overlapsNode(x, y));
        if (!chosen) {
            chosen = orderedCandidates
                .map(([x, y]) => [clamp(x, bounds.left, bounds.right - tw), clamp(y, bounds.top, bounds.bottom - th)] as const)
                .find(([x, y]) => !overlapsNode(x, y));
        }
        const [vx, vy] = chosen ?? [
            clamp(orderedCandidates[0][0], bounds.left, bounds.right - tw),
            clamp(orderedCandidates[0][1], bounds.top, bounds.bottom - th),
        ];

        setStyle(this.tip, "left", `${Math.round(vx - rootRect.left)}px`);
        setStyle(this.tip, "top", `${Math.round(vy - rootRect.top)}px`);
        this.tipSidecar.sync(this.tip, {
            hostRect: rootRect,
            sheet: isSheet,
            minLeft: bounds.left,
            maxRight: bounds.right,
            minTop: bounds.top,
            maxBottom: bounds.bottom,
            avoidRect: nodeRect,
        });
    }

    private cancelUnpoint(): void {
        if (this.unpointTimer) {
            window.clearTimeout(this.unpointTimer);
            this.unpointTimer = 0;
        }
    }

    private scheduleUnpoint(delayMs = 160): void {
        this.cancelUnpoint();
        this.unpointTimer = window.setTimeout(() => {
            this.unpointTimer = 0;
            if (this.pinnedId || this.tipSidecar.isHovered) return;
            this.point(null);
        }, delayMs);
    }

    private point(id: string | null): void {
        this.cancelUnpoint();
        const next = id ?? this.pinnedId ?? this.touchTarget ?? this.cursor;
        if (next === this.target && (!next || !this.tip.hidden)) return;
        this.target = next;
        this.renderPreview();
        this.renderTooltip();
    }

    // Holding to buy or give back, the same for pointer and Enter

    private canHold(id: string): boolean {
        const { owned } = this.state;
        if (owned.includes(id)) return true;
        return talentCost(talentPath(owned, id)) <= this.freePoints();
    }

    private startHold(id: string): void {
        this.cancelHold();
        if (!this.nodes.has(id) || !this.canHold(id)) return;
        this.held = id;
        const view = this.nodes.get(id)!;
        view.root.classList.add("is-held");
        this.holdTimer = window.setTimeout(() => {
            this.cancelHold();
            this.completeHold(id);
        }, HOLD_MS);
    }

    private cancelHold(): void {
        const id = this.held;
        if (id === null) return;
        this.held = null;
        window.clearTimeout(this.holdTimer);
        this.holdTimer = 0;
        this.nodes.get(id)?.root.classList.remove("is-held");
    }

    private completeHold(id: string): void {
        const { owned } = this.state;
        if (!this.nodes.has(id)) return;
        if (!owned.includes(id)) {
            const path = talentPath(owned, id);
            if (path.length && talentCost(path) <= this.freePoints()) this.actions.buy(path);
            return;
        }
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

    // Keyboard & gamepad navigation

    private moveTo(id: string | null): void {
        this.cursor = id;
        for (const [other, { root }] of this.nodes) root.tabIndex = other === id ? 0 : -1;
        if (id && this.root.contains(document.activeElement)) {
            this.nodes.get(id)!.root.focus({ preventScroll: true });
        }
        const spot = id ? this.nodes.get(id)?.spot : undefined;
        if (spot) {
            const seen = Math.max(1, this.viewW / (2 * TALENT_STEP * (this.scale || 1) * (1 + spot.row / 4)) - 1.5);
            this.turnTo(clamp(this.panTo, spot.column - seen, spot.column + seen));
        }
    }

    /** Walks to the nearest node in `(dx, dy)` using the fixed layout positions, so off-screen nodes are reachable too. */
    private moveCursor(dx: number, dy: number): void {
        this.cancelHold();
        this.touchTarget = null;
        if (this.cursor && this.nodes.has(this.cursor)) {
            const cur = this.nodes.get(this.cursor)!.spot;
            const { x, y } = talentPoint(cur, this.panTo);
            let best = "";
            let least = Infinity;
            for (const [id, { spot }] of this.nodes) {
                if (id === this.cursor) continue;
                const { x: ox, y: oy } = talentPoint(spot, this.panTo);
                const ahead = (ox - x) * dx + (oy - y) * dy;
                const aside = Math.abs((ox - x) * dy) + Math.abs((oy - y) * dx);
                const far = ahead + aside * 2.2;
                if (ahead > 4 && far < least) {
                    best = id;
                    least = far;
                }
            }
            if (best) this.moveTo(best);
        } else {
            const ready = [...this.nodes.values()].find(({ root }) => root.classList.contains("is-ready"));
            const first = ready?.def.id ?? (this.nodes.has("reload.1") ? "reload.1" : this.nodes.keys().next().value ?? null);
            this.moveTo(first);
        }
        this.point(this.cursor);
    }
}
