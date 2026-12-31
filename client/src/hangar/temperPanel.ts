import {
    CORE_BY_ID,
    CORE_TEMPER_BY_ID,
    clampCoreTemper,
    type ActiveTemperTier,
    type CoreId,
    type CoreUnit,
} from "../../../shared/src";
import { errorText, updateAccount } from "../account";
import { localizeText, t } from "../i18n";
import { el, noFocus, setShown, setText, toggleClass } from "../ui/arena/dom";
import { createCoreEmblemCanvas } from "../ui/components/coreCard";
import { setKeywordText } from "../ui/components/keywordText";
import { button } from "../ui/home/parts";
import { openWarpForCore } from "../ui/warp/warpOverlay";

const ROMAN: readonly [string, string, string, string, string, string, string] = [
    "0",
    "Ⅰ",
    "Ⅱ",
    "Ⅲ",
    "Ⅳ",
    "Ⅴ",
    "Ⅵ",
];

// Six symmetric hexagon node coordinates around center (50, 50) with radius 37%
const NODE_COORDS: readonly { readonly x: number; readonly y: number }[] = [
    { x: 50, y: 13 },     // I   — Zenith (0°)
    { x: 82.04, y: 31.5 }, // II  — Upper Right (60°)
    { x: 82.04, y: 68.5 }, // III — Lower Right (120°)
    { x: 50, y: 87 },     // IV  — Nadir (180°)
    { x: 17.96, y: 68.5 }, // V   — Lower Left (240°)
    { x: 17.96, y: 31.5 }, // VI  — Upper Left (300°)
];

export interface TemperPanelOptions {
    readonly coreId: CoreId;
    readonly unit?: CoreUnit;
    /** Invoked after real server-side manual Tempering activation succeeds. */
    readonly onActivated?: () => void;
    /** Invoked when jumping to Core Smelting (e.g. closing Hangar first if needed). */
    readonly onJumpToWarp?: (coreId: CoreId) => void;
}

// Persist selected tier per core across re-renders
let lastSelectedCore: CoreId | null = null;
let selectedTier: ActiveTemperTier = 1;

export function hasPendingTemperUnlock(unit?: CoreUnit | null): boolean {
    if (!unit) return false;
    const lit = clampCoreTemper(unit.temper ?? 0);
    const unlocked = clampCoreTemper(Math.max(lit, unit.temperUnlocked ?? lit));
    return unlocked > lit;
}

function r2(n: number): number {
    return Math.round(n * 100) / 100;
}

function polyPts(cx: number, cy: number, r: number, sides: number, rotDeg = 0): string {
    const rot = (rotDeg * Math.PI) / 180;
    const pts: string[] = [];
    for (let i = 0; i < sides; i++) {
        const a = rot + (i * Math.PI * 2) / sides;
        pts.push(`${r2(cx + Math.cos(a) * r)},${r2(cy + Math.sin(a) * r)}`);
    }
    return pts.join(" ");
}

/**
 * CoreTank First Forge Crucible 6-node Tempering sub-tab with 6-segment gauge,
 * forged astrolabe conduits, multi-spark lighting feedback, zero-shift inspector,
 * and a 2x3 quick-scan roster of all 6 tiers.
 */
export function createTemperPanel(opts: TemperPanelOptions): HTMLElement {
    const { coreId, unit } = opts;
    const core = CORE_BY_ID[coreId];
    const nodes = CORE_TEMPER_BY_ID[coreId];

    const lit = clampCoreTemper(unit?.temper ?? 0);
    const unlocked = clampCoreTemper(Math.max(lit, unit?.temperUnlocked ?? lit));

    if (lastSelectedCore !== coreId) {
        lastSelectedCore = coreId;
        const firstReady =
            unlocked > lit
                ? ((lit + 1) as ActiveTemperTier)
                : (Math.min(6, lit + 1) as ActiveTemperTier);
        selectedTier = firstReady;
    }

    let busy = false;
    let justLitTier: ActiveTemperTier | null = null;

    const root = el("div", `ctp-panel is-tier${core.tier}`, { "data-temper-core": coreId });
    const errorEl = el("div", "hg-upgrade-error ol-thin", { role: "alert", hidden: true });

    // 1. Header + 6-Segment Tempering Progress Gauge
    const progressEl = el("span", "ctp-prog ol-thin");

    const gaugeSegs = new Map<ActiveTemperTier, HTMLButtonElement>();
    const gaugeBar = el("div", "ctp-gauge", { role: "tablist", "aria-label": t("temper.title") });
    for (let i = 0; i < 6; i++) {
        const tier = (i + 1) as ActiveTemperTier;
        const seg = button("ctp-gauge-seg", () => {
            selectedTier = tier;
            render();
        }, [el("span", "ctp-gauge-lbl ol-thin", {}, [ROMAN[tier]])]);
        noFocus(seg);
        gaugeSegs.set(tier, seg);
        gaugeBar.append(seg);
    }

    const headEl = el("div", "ctp-head-card", {}, [
        el("div", "ctp-head", {}, [
            el("span", "ctp-title ol-thin", {}, [
                `${localizeText(core.name)} · ${t("temper.title")}`,
            ]),
            progressEl,
        ]),
        gaugeBar,
    ]);

    // 2. Framed First Forge Crucible Astrolabe Stage
    const svgHost = el("div", "ctp-svg-wrap");
    svgHost.innerHTML = buildCrucibleAstrolabeSvg();

    const centerEmblemEl = createCoreEmblemCanvas(coreId, 58).el;
    centerEmblemEl.style.width = "58px";
    centerEmblemEl.style.height = "58px";
    const centerEmblem = el("div", "ctp-center-emblem", {}, [centerEmblemEl]);

    const burstWrap = el("div", "ctp-burst-wrap", { "aria-hidden": "true" });
    burstWrap.innerHTML = buildForgeBurstSvg();

    const nodeBtns = new Map<ActiveTemperTier, HTMLButtonElement>();
    const dialEl = el("div", "ctp-dial", {}, [svgHost, centerEmblem, burstWrap]);

    for (let i = 0; i < 6; i++) {
        const tier = (i + 1) as ActiveTemperTier;
        const coord = NODE_COORDS[i];
        const btn = button(
            "ctp-node",
            () => {
                selectedTier = tier;
                render();
            },
            [
                el("span", "ctp-node-halo", { "aria-hidden": "true" }),
                el("span", "ctp-node-core ol-thin", {}, [ROMAN[tier]]),
                el("span", "ctp-node-dot", { "aria-hidden": "true" }),
            ],
        );
        btn.style.left = `${coord.x}%`;
        btn.style.top = `${coord.y}%`;
        btn.dataset.temperNode = String(tier);
        noFocus(btn);
        nodeBtns.set(tier, btn);
        dialEl.append(btn);
    }

    const stageCard = el("div", "ctp-stage-card", {}, [dialEl]);

    // 3. Zero-Shift Selected Tier Inspector Card
    const detailRoman = el("span", "ctp-det-roman ol-thin");
    const detailTitle = el("div", "ctp-det-title ol-thin");
    const detailBadge = el("span", "hg-pill ol-thin");
    const detailDesc = el("p", "ctp-det-desc");
    const actionHost = el("div", "ctp-det-actions");

    const detailCard = el("div", "ctp-detail", {}, [
        el("div", "ctp-det-head", {}, [
            el("div", "ctp-det-id", {}, [detailRoman, detailTitle]),
            detailBadge,
        ]),
        detailDesc,
        actionHost,
        errorEl,
    ]);

    // 4. Compact 2x3 Quick-Scan 6-Tier Roster
    const rosterBtns = new Map<ActiveTemperTier, HTMLButtonElement>();
    const rosterGrid = el("div", "ctp-roster");
    for (let i = 0; i < 6; i++) {
        const tier = (i + 1) as ActiveTemperTier;
        const nodeDef = nodes[i];
        const item = button(
            "ctp-roster-item",
            () => {
                selectedTier = tier;
                render();
            },
            [
                el("span", "ctp-roster-roman ol-thin", {}, [ROMAN[tier]]),
                el("span", "ctp-roster-name ol-thin", {}, [localizeText(nodeDef.name)]),
            ],
        );
        noFocus(item);
        rosterBtns.set(tier, item);
        rosterGrid.append(item);
    }

    root.append(headEl, stageCard, detailCard, rosterGrid);

    const triggerBurstAt = (tier: ActiveTemperTier) => {
        justLitTier = tier;
        const coord = NODE_COORDS[tier - 1];
        burstWrap.style.left = `${coord.x}%`;
        burstWrap.style.top = `${coord.y}%`;
        burstWrap.classList.remove("is-firing");
        centerEmblem.classList.remove("is-pulsing");
        void burstWrap.offsetWidth;
        burstWrap.classList.add("is-firing");
        centerEmblem.classList.add("is-pulsing");
    };

    const handleActivate = async (tier: ActiveTemperTier) => {
        if (!unit || busy) return;
        busy = true;
        setShown(errorEl, false);
        try {
            await updateAccount("temper", { unit: unit.id, tier });
            triggerBurstAt(tier);
            opts.onActivated?.();
        } catch (e) {
            setText(errorEl, errorText(e));
            setShown(errorEl, true);
        } finally {
            busy = false;
        }
    };

    const render = () => {
        setText(progressEl, t("temper.progress", { lit, unlocked }));
        toggleClass(dialEl, "is-maxed", lit >= 6);

        // Update SVG conduit states (`data-edge="1..6"`)
        const edges = svgHost.querySelectorAll<SVGElement>("[data-edge]");
        edges.forEach((edge) => {
            const idx = Number(edge.getAttribute("data-edge"));
            edge.classList.toggle("is-lit", idx <= lit);
            edge.classList.toggle("is-ready", idx === lit + 1 && idx <= unlocked);
        });

        for (let i = 0; i < 6; i++) {
            const tier = (i + 1) as ActiveTemperTier;
            const isLit = tier <= lit;
            const isReady = tier === lit + 1 && tier <= unlocked;
            const isQueued = tier > lit + 1 && tier <= unlocked;
            const isSel = tier === selectedTier;

            const btn = nodeBtns.get(tier)!;
            toggleClass(btn, "is-selected", isSel);
            toggleClass(btn, "is-lit", isLit);
            toggleClass(btn, "is-ready", isReady);
            toggleClass(btn, "is-queued", isQueued);
            toggleClass(btn, "is-locked", tier > unlocked);
            toggleClass(btn, "just-lit", justLitTier === tier);

            const seg = gaugeSegs.get(tier)!;
            toggleClass(seg, "is-selected", isSel);
            toggleClass(seg, "is-lit", isLit);
            toggleClass(seg, "is-ready", isReady);
            toggleClass(seg, "is-queued", isQueued);

            const rItem = rosterBtns.get(tier)!;
            toggleClass(rItem, "is-selected", isSel);
            toggleClass(rItem, "is-lit", isLit);
            toggleClass(rItem, "is-ready", isReady);
            toggleClass(rItem, "is-queued", isQueued);
        }

        const nodeDef = nodes[selectedTier - 1];
        setText(detailRoman, ROMAN[selectedTier]);
        setText(detailTitle, localizeText(nodeDef.name));
        setKeywordText(detailDesc, localizeText(nodeDef.description), { interactive: true });

        const isLit = selectedTier <= lit;
        const isNextReady = selectedTier === lit + 1 && selectedTier <= unlocked;
        const isQueued = selectedTier > lit + 1 && selectedTier <= unlocked;

        toggleClass(detailRoman, "is-lit", isLit);
        toggleClass(detailRoman, "is-ready", isNextReady);
        toggleClass(detailRoman, "is-queued", isQueued);

        actionHost.replaceChildren();
        if (isLit) {
            detailBadge.className = "hg-pill ctp-badge-lit ol-thin";
            setText(detailBadge, t("temper.stateLit"));
            actionHost.append(
                el("div", "ctp-lit-banner ol-thin", {}, [`★ ${t("temper.stateLit")}`]),
            );
        } else if (isNextReady) {
            detailBadge.className = "hg-pill ctp-badge-ready ol-thin";
            setText(detailBadge, t("temper.stateReady"));
            const actBtn = button(
                "ab ab-gold ctp-act-btn",
                () => void handleActivate(selectedTier),
                [t("temper.activateBtn", { roman: ROMAN[selectedTier] })],
            );
            actBtn.disabled = busy;
            actionHost.append(actBtn);
        } else if (isQueued) {
            detailBadge.className = "hg-pill ctp-badge-queued ol-thin";
            setText(detailBadge, t("temper.stateQueued"));
            const jumpNextBtn = button(
                "ab ab-blue ctp-act-btn",
                () => {
                    selectedTier = (lit + 1) as ActiveTemperTier;
                    render();
                },
                [t("temper.activateBtn", { roman: ROMAN[(lit + 1) as ActiveTemperTier] })],
            );
            actionHost.append(jumpNextBtn);
        } else {
            detailBadge.className = "hg-pill hg-pill-ro ol-thin";
            setText(detailBadge, t("temper.stateLocked"));
            const warpBtn = button(
                "ab ab-blue ctp-act-btn",
                () => {
                    if (opts.onJumpToWarp) opts.onJumpToWarp(coreId);
                    else openWarpForCore(coreId);
                },
                [t("hangar.goToWarp")],
            );
            actionHost.append(warpBtn);
        }
    };

    render();
    return root;
}

/** Pure flat-vector First Forge Crucible Astrolabe SVG (viewBox 0 0 200 200). */
function buildCrucibleAstrolabeSvg(): string {
    const ticks: string[] = [];
    for (let i = 0; i < 24; i++) {
        const a = (i * Math.PI * 2) / 24;
        const r0 = i % 4 === 0 ? 84 : 88;
        const r1 = 94;
        ticks.push(
            `M${r2(100 + Math.cos(a) * r0)} ${r2(100 + Math.sin(a) * r0)}L${r2(100 + Math.cos(a) * r1)} ${r2(100 + Math.sin(a) * r1)}`,
        );
    }

    const tracks: string[] = [];
    const conduits: string[] = [];
    const sockets: string[] = [];
    for (let i = 0; i < 6; i++) {
        const a = NODE_COORDS[i];
        const b = NODE_COORDS[(i + 1) % 6];
        const ax = r2(a.x * 2);
        const ay = r2(a.y * 2);
        const bx = r2(b.x * 2);
        const by = r2(b.y * 2);
        const spokeTier = i + 1;
        const edgeTargetTier = i < 5 ? i + 2 : 6;
        tracks.push(
            `<line class="ctp-track" x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" />`,
            `<line class="ctp-track" x1="100" y1="100" x2="${ax}" y2="${ay}" />`,
        );
        conduits.push(
            `<line class="ctp-edge" data-edge="${edgeTargetTier}" x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" />`,
            `<line class="ctp-spoke" data-edge="${spokeTier}" x1="100" y1="100" x2="${ax}" y2="${ay}" />`,
        );
        sockets.push(
            `<polygon class="ctp-socket" points="${polyPts(ax, ay, 22, 6, 30)}" />`,
        );
    }

    return `<svg class="ctp-svg" viewBox="0 0 200 200" aria-hidden="true">
        <polygon class="ctp-crucible-rim" points="${polyPts(100, 100, 96, 12, 15)}" />
        <circle class="ctp-crucible-deck" cx="100" cy="100" r="88" />
        <path class="ctp-ticks" d="${ticks.join(" ")}" />
        <circle class="ctp-ring-outer" cx="100" cy="100" r="74" />
        <circle class="ctp-ring-inner" cx="100" cy="100" r="46" />
        ${tracks.join("")}
        ${conduits.join("")}
        ${sockets.join("")}
    </svg>`;
}

/** Flat-vector expanding forge spark burst fired on manual tempering activation. */
function buildForgeBurstSvg(): string {
    const sparks: string[] = [];
    for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI * 2) / 8;
        const x1 = r2(Math.cos(a) * 18);
        const y1 = r2(Math.sin(a) * 18);
        const x2 = r2(Math.cos(a) * 34);
        const y2 = r2(Math.sin(a) * 34);
        sparks.push(
            `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${i % 2 === 0 ? "#ffe869" : "#f5a623"}" stroke-width="3.2" stroke-linecap="round"/>`,
        );
    }
    return `<svg class="ctp-burst-svg" viewBox="-40 -40 80 80" aria-hidden="true">
        <circle class="ctp-burst-circle" r="22" fill="none" stroke="#ffe869" stroke-width="4"/>
        ${sparks.join("")}
    </svg>`;
}
