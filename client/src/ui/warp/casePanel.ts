import type {
    CaseDropTier,
    CaseOpenResultItem,
    Rarity,
    WeaponCaseId,
    WeaponId,
    WeaponInstance,
} from "../../../../shared/src";
import {
    buildSpotlightCrestSvg,
    paintCaseReelBackdrop,
    paintCaseUnsealCeremony,
    paintTradeUpForgeCeremony,
    type CaseSpark,
} from "./warpArt";
import type { WarpHostDeps } from "./warpDeps";

const REEL_TOTAL_TILES = 48;
const REEL_WIN_INDEX = 38;
const REEL_TILE_W = 112;
const REEL_TILE_GAP = 8;
const REEL_PITCH = REEL_TILE_W + REEL_TILE_GAP;
const SLOT_ROMAN = ["Ⅰ", "Ⅱ", "Ⅲ"] as const;

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (audioCtx) return audioCtx;
    try {
        const Ctor =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return null;
        audioCtx = new Ctor();
        return audioCtx;
    } catch {
        return null;
    }
}

/** Metallic latch release thud when armored case unseals or Trade-Up anvil strikes. */
export function playVaultClunk(heavy = false): void {
    const ctx = getAudioContext();
    if (!ctx || ctx.state === "suspended") {
        void ctx?.resume?.().catch(() => {});
        return;
    }
    try {
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(heavy ? 185 : 260, now);
        osc.frequency.exponentialRampToValueAtTime(heavy ? 48 : 76, now + (heavy ? 0.19 : 0.11));
        gain.gain.setValueAtTime(heavy ? 0.11 : 0.075, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.21 : 0.13));
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + (heavy ? 0.22 : 0.14));
    } catch {}
}

/** Crisp procedural CS mechanical roulette click synced to tile crossings. */
export function playReelTick(tier: CaseDropTier): void {
    const ctx = getAudioContext();
    if (!ctx || ctx.state === "suspended") {
        void ctx?.resume?.().catch(() => {});
        return;
    }
    try {
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const isGold = tier === "gold";
        const isRed = tier === "red";
        osc.type = isGold ? "triangle" : "square";
        osc.frequency.setValueAtTime(isGold ? 1040 : isRed ? 820 : 610, now);
        osc.frequency.exponentialRampToValueAtTime(isGold ? 540 : 210, now + 0.032);
        gain.gain.setValueAtTime(isGold ? 0.07 : 0.036, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.038);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.042);
    } catch {}
}

/** Crisp metallic unlock chime on CS Case reveal (brighter chord for Gold Limited). */
export function playRevealChime(tier: CaseDropTier, isLimited: boolean): void {
    const ctx = getAudioContext();
    if (!ctx) return;
    try {
        const now = ctx.currentTime;
        const notes =
            tier === "gold" && isLimited
                ? [523.25, 659.25, 783.99, 1046.5]
                : tier === "gold" || tier === "red"
                  ? [440, 554.37, 659.25]
                  : [392, 493.88];
        notes.forEach((freq, idx) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = "triangle";
            const t0 = now + idx * 0.062;
            osc.frequency.setValueAtTime(freq, t0);
            gain.gain.setValueAtTime(0.062, t0);
            gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.34);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(t0);
            osc.stop(t0 + 0.36);
        });
    } catch {}
}

export function tierLabelKey(
    tier: CaseDropTier,
    isLimited: boolean,
): "case.tierGold" | "case.tierGoldOff" | "case.tierRed" | "case.tierPurple" | "case.tierBlue" {
    if (tier === "gold") return isLimited ? "case.tierGold" : "case.tierGoldOff";
    if (tier === "red") return "case.tierRed";
    if (tier === "purple") return "case.tierPurple";
    return "case.tierBlue";
}

export function tierRank(item: CaseOpenResultItem): number {
    if (item.tier === "gold" && item.isLimited) return 5;
    if (item.tier === "gold") return 4;
    if (item.tier === "red") return 3;
    if (item.tier === "purple") return 2;
    return 1;
}

function tierToCrestStars(tier: CaseDropTier): 3 | 4 | 5 {
    if (tier === "gold") return 5;
    if (tier === "red" || tier === "purple") return 4;
    return 3;
}

/** Animated flat CS float bar (`0.00 - 0.15 - 0.38 - 1.00`) with sliding marker needle & live odometer. */
export function buildWearGauge(deps: WarpHostDeps, wear: number, animate = false): HTMLElement {
    const { el, formatWearFloat, localizeText, t, wearStatMultipliers, wearTierOf } = deps;
    const tier = wearTierOf(wear);
    const mult = wearStatMultipliers(wear);
    const pct = Math.max(0.5, Math.min(99.5, wear * 100));

    const numValEl = el("span", "cc-wear-num-val", {}, [
        formatWearFloat(animate ? 0.999999 : wear),
    ]);
    const pin = el("span", "cc-wear-pin", {
        style: `left:${animate ? "99.5%" : `${pct.toFixed(2)}%`}`,
    });
    const track = el("div", "cc-wear-track", {}, [
        el("span", "cc-wear-seg is-fn"),
        el("span", "cc-wear-seg is-mw"),
        el("span", "cc-wear-seg is-ft"),
        el("span", "cc-wear-seg is-ww"),
        el("span", "cc-wear-seg is-bs"),
        pin,
    ]);

    if (animate) {
        const startVal = 0.999999;
        const durMs = 820;
        const t0 = performance.now();
        const stepNum = (now: number) => {
            if (!numValEl.isConnected) return;
            const p = Math.min(1, (now - t0) / durMs);
            const ease = 1 - Math.pow(1 - p, 3.2);
            const cur = startVal + (wear - startVal) * ease;
            numValEl.textContent = formatWearFloat(p >= 1 ? wear : cur);
            if (p < 1) requestAnimationFrame(stepNum);
        };
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                pin.style.left = `${pct.toFixed(2)}%`;
                requestAnimationFrame(stepNum);
            });
        });
    }

    return el("div", "cc-wear-card", {}, [
        el("div", "cc-wear-top", {}, [
            el("span", "cc-wear-tier ol-thin", { style: `color:${tier.color}` }, [localizeText(tier.name)]),
            el("span", "cc-wear-num ol-thin", {}, [`${t("case.wearLabel")} `, numValEl]),
        ]),
        track,
        el("div", "cc-wear-ticks", {}, [
            el("span", "cc-wear-tick is-start", { style: "left:0%" }, ["0.00"]),
            el("span", "cc-wear-tick", { style: "left:15%" }, ["0.15"]),
            el("span", "cc-wear-tick", { style: "left:38%" }, ["0.38"]),
            el("span", "cc-wear-tick is-end", { style: "left:100%" }, ["1.00"]),
        ]),
        el("div", "cc-wear-stats ol-thin", {}, [
            el("span", "cc-wear-pill is-dmg", {}, [
                t("case.wearBonusLine", {
                    dmg: Math.round((mult.damageMul - 1) * 100),
                    rld: Math.round((mult.reloadRateMul - 1) * 100),
                }),
            ]),
            el("span", "cc-wear-pill is-dps", {}, [`DPS ×${mult.dpsMul.toFixed(2)}`]),
        ]),
    ]);
}

interface DecoyEntry {
    readonly tier: CaseDropTier;
    readonly isLimited: boolean;
    readonly weapon: WeaponId;
    readonly rarity: Rarity;
    readonly wear?: number;
    readonly statTrak?: boolean;
    readonly qty: number;
}

function buildReelTiles(deps: WarpHostDeps, caseId: WeaponCaseId, winner: CaseOpenResultItem): DecoyEntry[] {
    const def = deps.WEAPON_CASE_BY_ID[caseId];
    const stdPool = deps.STANDARD_WEAPONS.map((w) => w.id);
    const pick = <T,>(arr: readonly T[]) => arr[Math.floor(Math.random() * arr.length)];
    const tiles: DecoyEntry[] = [];
    for (let i = 0; i < REEL_TOTAL_TILES; i++) {
        if (i === REEL_WIN_INDEX) {
            tiles.push({
                tier: winner.tier,
                isLimited: winner.isLimited,
                weapon: winner.weapon,
                rarity: winner.rarity,
                wear: winner.wear,
                statTrak: winner.statTrak,
                qty: winner.qty,
            });
            continue;
        }
        const nearMiss = (i === REEL_WIN_INDEX - 1 || i === REEL_WIN_INDEX + 1) && Math.random() < 0.32;
        const r = Math.random();
        if (nearMiss || r < 0.08) {
            tiles.push({
                tier: "gold",
                isLimited: true,
                weapon: pick(def.featuredWeapons),
                rarity: 7,
                wear: 0.04,
                qty: 1,
            });
        } else if (r < 0.18) {
            tiles.push({ tier: "red", isLimited: false, weapon: pick(stdPool), rarity: 7, qty: 1 });
        } else if (r < 0.41) {
            tiles.push({ tier: "purple", isLimited: false, weapon: pick(stdPool), rarity: 6, qty: 1 });
        } else {
            tiles.push({ tier: "blue", isLimited: false, weapon: pick(stdPool), rarity: 5, qty: 3 });
        }
    }
    return tiles;
}

function spawnNeedleSparks(sparks: CaseSpark[], cx: number, cy: number, tier: CaseDropTier, burst = false): void {
    const count = burst ? 22 : tier === "gold" ? 9 : 4;
    const fill =
        tier === "gold"
            ? "#ffe869"
            : tier === "red"
              ? "#ff4d5a"
              : tier === "purple"
                ? "#c278ff"
                : "#7be0f2";
    const stroke =
        tier === "gold"
            ? "#c6861c"
            : tier === "red"
              ? "#b0232e"
              : tier === "purple"
                ? "#7d3ec4"
                : "#3a8999";
    for (let i = 0; i < count; i++) {
        const fromTop = i % 2 === 0;
        const ang = burst
            ? (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.3
            : (fromTop ? -Math.PI * 0.5 : Math.PI * 0.5) + (Math.random() - 0.5) * 1.1;
        const spd = burst ? 150 + Math.random() * 240 : 85 + Math.random() * 140;
        sparks.push({
            x: cx + (Math.random() - 0.5) * (burst ? 18 : 8),
            y: burst ? cy : cy + (fromTop ? -74 : 74),
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            size: burst ? 6 + Math.random() * 7 : 4.5 + Math.random() * 4.5,
            rot: Math.random() * Math.PI * 2,
            vrot: (Math.random() - 0.5) * 9,
            life: 0,
            maxLife: burst ? 0.52 + Math.random() * 0.25 : 0.32 + Math.random() * 0.18,
            fill: i % 3 === 0 ? "#ffffff" : fill,
            stroke,
            sides: i % 2 === 0 ? 4 : 3,
        });
    }
}

function stepSparks(sparks: CaseSpark[], dt: number): void {
    for (let i = sparks.length - 1; i >= 0; i--) {
        const sp = sparks[i];
        sp.life += dt;
        if (sp.life >= sp.maxLife) {
            sparks.splice(i, 1);
            continue;
        }
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.vx *= 0.94;
        sp.vy *= 0.94;
        sp.rot += sp.vrot * dt;
    }
}

export interface CaseCeremonyCallbacks {
    readonly isReducedMotion: () => boolean;
    readonly onCloseToHangar?: () => void;
    readonly onDone: () => void;
}

/**
 * 3-Act Theatrical CS Weapon Case & Trade-Up Ceremony inside `#warp-overlay`:
 * - Trade-Up: 3->1 Forge Convergence on Canvas -> Sunburst Spotlight + Counting Wear Odometer
 * - Case Open: Act 1 Armored Vault Unseal -> Act 2 Live-Spark Mechanical Roulette + Lock-On Burst
 *   -> Act 3 Sunburst Spotlight / Cascading 10-Case Summary.
 */
export function runCaseCeremony(
    deps: WarpHostDeps,
    canvas: HTMLCanvasElement,
    host: HTMLElement,
    caseId: WeaponCaseId,
    items: readonly CaseOpenResultItem[],
    isTradeUp: boolean,
    cb: CaseCeremonyCallbacks,
): () => void {
    const { WEAPON_BY_ID, button, createBarrelCell, el, formatWearFloat, localizeText, setShown, t, wearTierOf } = deps;
    const ctx = canvas.getContext("2d")!;
    let rafId = 0;
    let finished = false;

    const sizeCanvas = (): { w: number; h: number } => {
        const rect = canvas.parentElement?.getBoundingClientRect();
        const w = Math.max(320, Math.round(rect?.width ?? 948));
        const h = Math.max(240, Math.round(rect?.height ?? 690));
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const tw = Math.round(w * dpr);
        const th = Math.round(h * dpr);
        if (canvas.width !== tw || canvas.height !== th) {
            canvas.width = tw;
            canvas.height = th;
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        return { w, h };
    };

    const cancel = () => {
        if (rafId) {
            cancelAnimationFrame(rafId);
            rafId = 0;
        }
        finished = true;
    };

    const bestItem = [...items].sort((a, b) => tierRank(b) - tierRank(a) || (a.wear ?? 1) - (b.wear ?? 1))[0];
    const isMulti = items.length > 1;

    const showFinal = () => {
        if (finished) return;
        finished = true;
        if (rafId) {
            cancelAnimationFrame(rafId);
            rafId = 0;
        }
        setShown(canvas, false);
        if (!cb.isReducedMotion()) {
            playRevealChime(bestItem.tier, bestItem.isLimited);
        }
        if (isMulti) {
            renderSummary();
        } else {
            renderSpotlight(bestItem, false);
        }
    };

    const renderSpotlight = (item: CaseOpenResultItem, fromSummary: boolean) => {
        const wDef = WEAPON_BY_ID[item.weapon];
        const cell = createBarrelCell({
            kind: item.weapon,
            rarity: item.rarity,
            count: item.qty,
            named: false,
            extraClass: "cc-spot-cell",
            ...(item.wear !== undefined ? { wear: item.wear, statTrak: item.statTrak } : {}),
        });
        const badgeNodes: HTMLElement[] = [
            el("span", `cc-spot-tier is-${item.tier}${item.isLimited ? " is-lim" : ""} ol-thin`, {}, [
                isTradeUp ? t("case.tradeUpSuccess") : t(tierLabelKey(item.tier, item.isLimited)),
            ]),
        ];
        if (item.statTrak) {
            badgeNodes.push(el("span", "cc-spot-st ol-thin", {}, [t("case.statTrakLabel")]));
        }
        const actions: HTMLElement[] = [];
        if (fromSummary) {
            actions.push(button("ab ab-gray cc-spot-act", () => renderSummary(), [t("case.backSummary")]));
        }
        if (item.isLimited && cb.onCloseToHangar) {
            actions.push(button("ab ab-blue cc-spot-act", () => cb.onCloseToHangar?.(), [t("case.goHangar")]));
        }
        actions.push(button("ab ab-green cc-spot-act", () => cb.onDone(), [t("warp.done")]));

        const bodyNodes: HTMLElement[] = [
            el("div", "cc-spot-badges", {}, badgeNodes),
            el("div", `cc-spot-hero is-${item.tier}`, {}, [cell]),
            el("h3", "cc-spot-name ol", {}, [
                item.qty > 1 ? `${localizeText(wDef.name)} ×${item.qty}` : localizeText(wDef.name),
            ]),
        ];
        if (item.wear !== undefined) {
            bodyNodes.push(buildWearGauge(deps, item.wear, !cb.isReducedMotion()));
        }
        bodyNodes.push(el("div", "cc-spot-actions", {}, actions));

        const crestHost = el("div", "cc-spot-crest-host", { "aria-hidden": "true" });
        crestHost.innerHTML = buildSpotlightCrestSvg(tierToCrestStars(item.tier));

        host.replaceChildren(
            el("div", `cc-spot-wrap is-${item.tier}`, {}, [
                crestHost,
                el("div", `cc-spot-card is-${item.tier}`, {}, bodyNodes),
            ]),
        );
    };

    const renderSummary = () => {
        const sorted = [...items].sort((a, b) => tierRank(b) - tierRank(a) || (a.wear ?? 1) - (b.wear ?? 1));
        const goldCnt = sorted.filter((x) => x.tier === "gold").length;
        const redCnt = sorted.filter((x) => x.tier === "red").length;
        const purpCnt = sorted.filter((x) => x.tier === "purple").length;
        const blueCnt = sorted.filter((x) => x.tier === "blue").length;

        const tallies: HTMLElement[] = [];
        if (goldCnt) tallies.push(el("span", "cw-sum-tally is-s5 ol-thin", {}, [`★ ×${goldCnt}`]));
        if (redCnt) tallies.push(el("span", "cw-sum-tally is-red ol-thin", {}, [`S ×${redCnt}`]));
        if (purpCnt) tallies.push(el("span", "cw-sum-tally is-s4 ol-thin", {}, [`U ×${purpCnt}`]));
        if (blueCnt) tallies.push(el("span", "cw-sum-tally is-s3 ol-thin", {}, [`M ×${blueCnt}`]));

        const cards = sorted.map((item, idx) => {
            const wDef = WEAPON_BY_ID[item.weapon];
            const cell = createBarrelCell({
                kind: item.weapon,
                rarity: item.rarity,
                count: item.qty,
                named: false,
                extraClass: "cc-sum-cell",
                ...(item.wear !== undefined ? { wear: item.wear, statTrak: item.statTrak } : {}),
            });
            const metaText =
                item.wear !== undefined
                    ? `${localizeText(wearTierOf(item.wear).shortName)} ${formatWearFloat(item.wear).slice(0, 6)}`
                    : item.qty > 1
                      ? `×${item.qty}`
                      : t(tierLabelKey(item.tier, item.isLimited));
            const tierColor = item.wear !== undefined ? wearTierOf(item.wear).color : "";
            const card = el(
                "button",
                `cc-sum-card is-${item.tier}${item.isLimited ? " is-lim" : ""}`,
                { type: "button", style: `--i:${idx}` },
                [
                    cell,
                    el("div", "cc-sum-name ol-thin", {}, [localizeText(wDef.name)]),
                    el("div", "cc-sum-sub ol-thin", tierColor ? { style: `color:${tierColor}` } : {}, [metaText]),
                ],
            );
            if (item.wear !== undefined) {
                card.addEventListener("click", () => renderSpotlight(item, true));
            }
            return card;
        });

        const footBtns: HTMLElement[] = [];
        if (sorted.some((x) => x.isLimited) && cb.onCloseToHangar) {
            footBtns.push(button("ab ab-blue cw-sum-btn", () => cb.onCloseToHangar?.(), [t("case.goHangar")]));
        }
        footBtns.push(button("ab ab-green cw-sum-btn", () => cb.onDone(), [t("warp.done")]));

        host.replaceChildren(
            el("div", "cw-summary cc-sum-wrap", {}, [
                el("div", "cw-sum-head", {}, [
                    el("div", "cw-sum-title-row", {}, [
                        el("h3", "cw-sum-title ol", {}, [t("case.summaryTitle")]),
                        ...tallies,
                    ]),
                ]),
                el("div", "cc-sum-grid-wrap", {}, [el("div", "cc-sum-grid", {}, cards)]),
                el("div", "cw-sum-foot", {}, footBtns),
            ]),
        );
    };

    if (cb.isReducedMotion()) {
        showFinal();
        return cancel;
    }

    // Trade-Up 3->1 Forge Convergence Ceremony on full-stage Canvas
    if (isTradeUp) {
        setShown(canvas, true);
        const skipBtn = button("ab ab-gray cw-skip-btn", () => showFinal(), [t("case.skip")]);
        host.replaceChildren(el("div", "cc-canvas-hud", {}, [skipBtn]));
        const startMs = performance.now();
        const durMs = 1350;
        let clunked = false;

        const frame = (now: number) => {
            if (finished) return;
            const p = Math.min(1, (now - startMs) / durMs);
            if (!clunked && p >= 0.56) {
                clunked = true;
                playVaultClunk(true);
            }
            const { w, h } = sizeCanvas();
            paintTradeUpForgeCeremony(ctx, w, h, p);
            if (p < 1) {
                rafId = requestAnimationFrame(frame);
            } else {
                rafId = 0;
                showFinal();
            }
        };
        rafId = requestAnimationFrame(frame);
        return cancel;
    }

    // Case Open: Act 1 Armored Vault Unseal -> Act 2 Mechanical Roulette + Live Sparks + Lock-On Climax
    setShown(canvas, true);
    const tiles = buildReelTiles(deps, caseId, bestItem);
    const tileEls = tiles.map((entry, idx) => {
        const wDef = WEAPON_BY_ID[entry.weapon];
        const cell = createBarrelCell({
            kind: entry.weapon,
            rarity: entry.rarity,
            count: entry.qty,
            named: false,
            extraClass: "cc-reel-cell",
            ...(entry.wear !== undefined ? { wear: entry.wear, statTrak: entry.statTrak } : {}),
        });
        const label = entry.tier === "gold" && entry.isLimited ? t("case.reelLimited") : localizeText(wDef.name);
        return el(
            "div",
            `cc-reel-tile is-${entry.tier}${entry.isLimited ? " is-lim" : ""}${idx === REEL_WIN_INDEX ? " is-target" : ""}`,
            {},
            [el("div", "cc-reel-band"), cell, el("span", "cc-reel-lbl ol-thin", {}, [label])],
        );
    });

    const track = el("div", "cc-reel-track", {}, tileEls);
    const needle = el("div", "cc-reel-needle", { "aria-hidden": "true" }, [
        el("span", "cc-reel-arrow is-top"),
        el("span", "cc-reel-line"),
        el("span", "cc-reel-arrow is-bot"),
    ]);
    const viewport = el("div", "cc-reel-viewport", {}, [track, needle]);
    const header = el("div", "cc-reel-head ol", {}, [t("case.rolling")]);
    const skipBtn = button("ab ab-gray cc-reel-skip", () => showFinal(), [t("case.skip")]);
    const reelStage = el("div", "cc-reel-stage is-sealed", {}, [header, viewport, skipBtn]);
    host.replaceChildren(reelStage);

    const unsealMs = 560;
    const spinMs = isMulti ? 2300 : 3200;
    const lockMs = 560;
    const startMs = performance.now();
    let prevMs = startMs;
    let unsealClunked = false;
    let reelRevealed = false;
    let targetX = 0;
    let vw = 720;
    let lastCrossedIdx = -1;
    let activeTier: CaseDropTier = "blue";
    let lockBurstDone = false;
    const sparks: CaseSpark[] = [];

    const frame = (now: number) => {
        if (finished) return;
        const dt = Math.min(0.05, Math.max(0.001, (now - prevMs) / 1000));
        prevMs = now;
        const elapsed = now - startMs;
        const { w, h } = sizeCanvas();

        // Act 1: Armored Vault Unseal
        if (elapsed < unsealMs) {
            const p1 = elapsed / unsealMs;
            if (!unsealClunked && p1 >= 0.34) {
                unsealClunked = true;
                playVaultClunk(false);
            }
            paintCaseUnsealCeremony(ctx, w, h, p1, bestItem.tier);
            rafId = requestAnimationFrame(frame);
            return;
        }

        // Enter Act 2: Reveal DOM Roulette over Live Spark Canvas
        if (!reelRevealed) {
            reelRevealed = true;
            reelStage.classList.remove("is-sealed");
            vw = viewport.clientWidth || 720;
            const jitter = (Math.random() - 0.5) * 44;
            const winCenter = REEL_WIN_INDEX * REEL_PITCH + REEL_TILE_W * 0.5 + jitter;
            targetX = Math.max(0, winCenter - vw * 0.5);
        }

        const spinElapsed = elapsed - unsealMs;
        const pSpin = Math.min(1, spinElapsed / spinMs);
        const ease = 1 - Math.pow(1 - pSpin, 4.5);
        const curX = targetX * ease;
        track.style.transform = `translate3d(${-curX.toFixed(1)}px, 0, 0)`;

        const centerWorldX = curX + vw * 0.5;
        const crossedIdx = Math.floor(centerWorldX / REEL_PITCH);
        if (crossedIdx !== lastCrossedIdx && crossedIdx >= 0 && crossedIdx < tiles.length) {
            lastCrossedIdx = crossedIdx;
            const tile = tiles[crossedIdx];
            activeTier = tile.tier;
            playReelTick(tile.tier);
            spawnNeedleSparks(sparks, w * 0.5, h * 0.5, tile.tier, false);
            needle.classList.remove("is-tick");
            void needle.offsetWidth;
            needle.classList.add("is-tick");
        }

        let lockProgress = 0;
        if (pSpin >= 1) {
            const lockElapsed = spinElapsed - spinMs;
            lockProgress = Math.min(1, lockElapsed / lockMs);
            activeTier = bestItem.tier;
            if (!lockBurstDone) {
                lockBurstDone = true;
                tileEls[REEL_WIN_INDEX]?.classList.add("is-winner");
                viewport.classList.add("is-locked");
                playVaultClunk(bestItem.tier === "gold");
                spawnNeedleSparks(sparks, w * 0.5, h * 0.5, bestItem.tier, true);
            }
        }

        stepSparks(sparks, dt);
        paintCaseReelBackdrop(ctx, w, h, curX, activeTier, lockProgress, sparks);

        if (lockProgress < 1) {
            rafId = requestAnimationFrame(frame);
        } else {
            rafId = 0;
            showFinal();
        }
    };

    rafId = requestAnimationFrame(frame);
    return cancel;
}

export interface ArmoryController {
    readonly render: (host: HTMLElement) => void;
    readonly clearSelection: () => void;
}

type ArmorySort = "wear" | "newest" | "statTrak";

/** Armory Vault + 3->1 CS Trade-Up Workbench (43-ui-style compliant 3-layer neutral surfaces). */
export function createArmoryController(
    deps: WarpHostDeps,
    caseId: WeaponCaseId,
    callbacks: {
        readonly onBusyChange: (busy: boolean) => void;
        readonly onAccountUpdated: () => void;
        readonly onError: (msg: string) => void;
        readonly onTradeUpResult: (item: CaseOpenResultItem) => void;
        readonly onOpenConfirm: (title: string, body: string, onConfirm: () => Promise<void>) => void;
        readonly onInspectInstance: (inst: WeaponInstance) => void;
    },
): ArmoryController {
    const {
        CASE_DISMANTLE_ALLOY,
        CASE_TRADEUP_INPUT_COUNT,
        WEAPON_BY_ID,
        button,
        createBarrelCell,
        el,
        errorText,
        formatGroupedInt,
        formatWearFloat,
        getAccount,
        localizeText,
        previewTradeUpStatTrakChance,
        previewTradeUpWear,
        submit,
        t,
        wearStatMultipliers,
        wearTierOf,
    } = deps;

    const selectedIds: string[] = [];
    let sortMode: ArmorySort = "wear";
    let busy = false;
    let hostRef: HTMLElement | null = null;

    const clearSelection = () => {
        selectedIds.length = 0;
    };

    const toggleSelect = (inst: WeaponInstance) => {
        if (inst.locked || busy) return;
        const idx = selectedIds.indexOf(inst.id);
        if (idx >= 0) {
            selectedIds.splice(idx, 1);
        } else if (selectedIds.length < CASE_TRADEUP_INPUT_COUNT) {
            selectedIds.push(inst.id);
        }
        if (hostRef) render(hostRef);
    };

    const executeTradeUp = async () => {
        if (busy || selectedIds.length !== CASE_TRADEUP_INPUT_COUNT) return;
        busy = true;
        callbacks.onBusyChange(true);
        try {
            const res = await submit("case-tradeup", { caseId, instanceIds: [...selectedIds] });
            selectedIds.length = 0;
            callbacks.onAccountUpdated();
            if (res.result && "caseId" in res.result) {
                callbacks.onTradeUpResult(res.result as CaseOpenResultItem);
            }
        } catch (err) {
            callbacks.onError(errorText(err));
        } finally {
            busy = false;
            callbacks.onBusyChange(false);
            if (hostRef) render(hostRef);
        }
    };

    const toggleLock = async (inst: WeaponInstance) => {
        if (busy) return;
        busy = true;
        callbacks.onBusyChange(true);
        try {
            await submit("case-lock", { id: inst.id, locked: !inst.locked });
            if (!inst.locked) {
                const idx = selectedIds.indexOf(inst.id);
                if (idx >= 0) selectedIds.splice(idx, 1);
            }
            callbacks.onAccountUpdated();
        } catch (err) {
            callbacks.onError(errorText(err));
        } finally {
            busy = false;
            callbacks.onBusyChange(false);
            if (hostRef) render(hostRef);
        }
    };

    const requestDismantle = (inst: WeaponInstance) => {
        if (busy || inst.locked) return;
        const wName = localizeText(WEAPON_BY_ID[inst.kind].name);
        const wearStr = `${localizeText(wearTierOf(inst.wear).name)} ${formatWearFloat(inst.wear)}`;
        callbacks.onOpenConfirm(
            t("case.dismantleConfirmTitle"),
            t("case.dismantleConfirmBody", {
                name: wName,
                wear: wearStr,
                alloy: formatGroupedInt(CASE_DISMANTLE_ALLOY),
            }),
            async () => {
                busy = true;
                callbacks.onBusyChange(true);
                try {
                    await submit("case-dismantle", { id: inst.id });
                    const idx = selectedIds.indexOf(inst.id);
                    if (idx >= 0) selectedIds.splice(idx, 1);
                    callbacks.onAccountUpdated();
                    callbacks.onError(t("case.dismantleDone", { alloy: formatGroupedInt(CASE_DISMANTLE_ALLOY) }));
                } catch (err) {
                    callbacks.onError(errorText(err));
                } finally {
                    busy = false;
                    callbacks.onBusyChange(false);
                    if (hostRef) render(hostRef);
                }
            },
        );
    };

    const render = (host: HTMLElement) => {
        hostRef = host;
        const acct = getAccount();
        const rawInst = (acct?.weaponInstances ?? []).filter((x) => x.caseId === caseId);

        for (let i = selectedIds.length - 1; i >= 0; i--) {
            const match = rawInst.find((x) => x.id === selectedIds[i]);
            if (!match || match.locked) selectedIds.splice(i, 1);
        }

        const allInst = [...rawInst].sort((a, b) => {
            if (sortMode === "newest") return b.createdAt - a.createdAt || a.wear - b.wear;
            if (sortMode === "statTrak") return Number(b.statTrak) - Number(a.statTrak) || a.wear - b.wear;
            return a.wear - b.wear;
        });

        const equippedSet = new Set<string>();
        for (const l of acct?.loadouts ?? []) {
            for (const w of l.weapons) {
                if (w.instanceId) equippedSet.add(w.instanceId);
            }
        }

        const selectedObjs = selectedIds
            .map((id) => rawInst.find((x) => x.id === id))
            .filter((x): x is WeaponInstance => Boolean(x));

        // 1. Structured 3->1 Trade-Up Contract Bench (Inputs -> Predicted Output -> Actions)
        const slotNodes: HTMLElement[] = [];
        for (let i = 0; i < CASE_TRADEUP_INPUT_COUNT; i++) {
            const inst = selectedObjs[i];
            if (inst) {
                const cell = createBarrelCell({
                    kind: inst.kind,
                    rarity: inst.rarity,
                    count: 1,
                    named: false,
                    extraClass: "cc-tu-cell",
                    wear: inst.wear,
                    statTrak: inst.statTrak,
                });
                slotNodes.push(
                    button("cc-tu-slot is-filled", () => toggleSelect(inst), [
                        el("span", "cc-tu-num ol-thin", {}, [SLOT_ROMAN[i]]),
                        cell,
                        el("span", "cc-tu-slot-f ol-thin", { style: `color:${wearTierOf(inst.wear).color}` }, [
                            formatWearFloat(inst.wear).slice(0, 6),
                        ]),
                    ]),
                );
            } else {
                slotNodes.push(
                    el("div", "cc-tu-slot is-empty", {}, [
                        el("span", "cc-tu-empty-r ol-thin", {}, [SLOT_ROMAN[i]]),
                    ]),
                );
            }
        }

        // Visual Output Preview Card (eliminates dead empty void between slots & buttons!)
        let outputPreview: HTMLElement;
        if (selectedObjs.length > 0) {
            const pred = previewTradeUpWear(selectedObjs.map((x) => x.wear));
            const stPct = Math.round(previewTradeUpStatTrakChance(selectedObjs.map((x) => x.statTrak)) * 100);
            const midTier = wearTierOf((pred.minWear + pred.maxWear) * 0.5);
            const ready = selectedObjs.length === CASE_TRADEUP_INPUT_COUNT;
            outputPreview = el("div", `cc-tu-out${ready ? " is-ready" : ""}`, {}, [
                el("div", "cc-tu-out-ico ol", { style: `color:${midTier.color}` }, ["?"]),
                el("div", "cc-tu-out-meta", {}, [
                    el("div", "cc-tu-out-k ol-thin", {}, [t("case.tradeUpOutLabel")]),
                    el("div", "cc-tu-out-v ol-thin", { style: `color:${midTier.color}` }, [
                        `${formatWearFloat(pred.minWear).slice(0, 6)} – ${formatWearFloat(pred.maxWear).slice(0, 6)}`,
                    ]),
                    el("div", "cc-tu-out-sub ol-thin", {}, [
                        `${localizeText(midTier.shortName)} · ${t("case.tradeUpStShort", { st: stPct })}`,
                    ]),
                ]),
            ]);
        } else {
            outputPreview = el("div", "cc-tu-out is-idle", {}, [
                el("div", "cc-tu-out-ico ol", {}, ["?"]),
                el("div", "cc-tu-out-meta", {}, [
                    el("div", "cc-tu-out-k ol-thin", {}, [t("case.tradeUpOutLabel")]),
                    el("div", "cc-tu-out-sub", {}, [t("case.tradeUpEmptyOut")]),
                ]),
            ]);
        }

        const runTuBtn = button("ab ab-green cc-tu-go", () => void executeTradeUp(), [t("case.tradeUpBtn")]);
        runTuBtn.disabled = busy || selectedObjs.length !== CASE_TRADEUP_INPUT_COUNT;
        const clearBtn = button(
            "ab ab-gray cc-tu-clr",
            () => {
                selectedIds.length = 0;
                render(host);
            },
            [t("case.tradeUpClear")],
        );
        clearBtn.disabled = busy || selectedObjs.length === 0;

        const tradeUpBench = el("div", "cw-page-card cc-tu-bench", {}, [
            el("div", "cc-tu-head", {}, [
                el("div", "cc-tu-title-wrap", {}, [
                    el("h3", "cw-page-h ol", {}, [t("case.tradeUpTitle")]),
                    el("span", "cc-tu-rule", {}, [t("case.tradeUpShortRule")]),
                ]),
                el("span", "cc-tu-count ol-thin", {}, [`${selectedObjs.length} / ${CASE_TRADEUP_INPUT_COUNT}`]),
            ]),
            el("div", "cc-tu-eq", {}, [
                el("div", "cc-tu-slots", {}, slotNodes),
                el("div", "cc-tu-arrow ol", { "aria-hidden": "true" }, ["→"]),
                outputPreview,
                el("div", "cc-tu-actions", {}, [runTuBtn, clearBtn]),
            ]),
        ]);

        // 2. Clean Vault Toolbar (White Heading + Count Pill + Sort Filter Chips — 43-ui-style §3.2 & §3.5)
        const makeSortBtn = (mode: ArmorySort, labelKey: "case.sortWear" | "case.sortNewest" | "case.sortStatTrak") => {
            const btn = button(
                `cc-sort-chip ol-thin${sortMode === mode ? " is-active" : ""}`,
                () => {
                    sortMode = mode;
                    render(host);
                },
                [t(labelKey)],
            );
            btn.setAttribute("aria-pressed", String(sortMode === mode));
            return btn;
        };

        const vaultBar = el("div", "cc-vault-bar", {}, [
            el("div", "cc-vault-title-row", {}, [
                el("span", "cc-vault-h ol-thin", {}, [t("case.vaultHeading")]),
                el("span", "cc-vault-cnt ol-thin", {}, [String(allInst.length)]),
                el("span", "cc-vault-tip", {}, [t("case.vaultPickHint")]),
            ]),
            el("div", "cc-sort-group", {}, [
                makeSortBtn("wear", "case.sortWear"),
                makeSortBtn("newest", "case.sortNewest"),
                makeSortBtn("statTrak", "case.sortStatTrak"),
            ]),
        ]);

        // 3. Calm, Tactile Owned Armory Grid (Click Card to Select for Trade-Up, Click Cell to Inspect)
        let gridNode: HTMLElement;
        if (!allInst.length) {
            gridNode = el("div", "cw-empty", {}, [t("case.armoryEmpty")]);
        } else {
            const cards = allInst.map((inst) => {
                const wDef = WEAPON_BY_ID[inst.kind];
                const tier = wearTierOf(inst.wear);
                const mult = wearStatMultipliers(inst.wear);
                const selIdx = selectedIds.indexOf(inst.id);
                const isSel = selIdx >= 0;
                const isEq = equippedSet.has(inst.id);
                const canPick = !inst.locked && (isSel || selectedIds.length < CASE_TRADEUP_INPUT_COUNT);

                const cell = createBarrelCell({
                    kind: inst.kind,
                    rarity: inst.rarity,
                    count: 1,
                    named: false,
                    pressable: true,
                    extraClass: "cc-inv-cell",
                    wear: inst.wear,
                    statTrak: inst.statTrak,
                });
                cell.title = t("case.inspectTip");
                cell.addEventListener("click", (e) => {
                    e.stopPropagation();
                    callbacks.onInspectInstance(inst);
                });

                const lockBtn = button(
                    `ab ${inst.locked ? "ab-blue" : "ab-gray"} cc-inv-btn`,
                    () => void toggleLock(inst),
                    [t(inst.locked ? "case.unlock" : "case.lock")],
                );
                lockBtn.disabled = busy;
                lockBtn.addEventListener("click", (e) => e.stopPropagation());

                const disBtn = button(
                    "ab ab-red cc-inv-btn",
                    () => requestDismantle(inst),
                    [t("case.dismantle")],
                );
                disBtn.disabled = busy || inst.locked;
                disBtn.addEventListener("click", (e) => e.stopPropagation());

                const statusTags: HTMLElement[] = [];
                if (inst.statTrak) {
                    statusTags.push(
                        el("span", "cc-inv-badge is-st ol-thin", {}, [t("case.statTrakShort", { count: inst.kills })]),
                    );
                }
                if (isEq) {
                    statusTags.push(el("span", "cc-inv-badge is-eq ol-thin", {}, [t("case.inLoadout")]));
                }
                if (inst.locked) {
                    statusTags.push(el("span", "cc-inv-badge is-lk ol-thin", {}, [t("case.locked")]));
                }

                const miniFill = el("i", "cc-mini-wear-pin", {
                    style: `left:${Math.max(2, Math.min(98, inst.wear * 100)).toFixed(1)}%;background:${tier.color}`,
                });
                const miniBar = el("div", "cc-mini-wear", {}, [miniFill]);

                const card = el(
                    "div",
                    `cc-inv-card${isSel ? " is-selected" : ""}${inst.locked ? " is-locked" : ""}${canPick ? " is-pickable" : ""}`,
                    {},
                    [
                        ...(isSel ? [el("span", "cc-inv-sel-tag ol-thin", {}, [SLOT_ROMAN[selIdx]])] : []),
                        el("div", "cc-inv-top", {}, [
                            cell,
                            el("div", "cc-inv-info", {}, [
                                el("div", "cc-inv-name-row", {}, [
                                    el("span", "cc-inv-name ol-thin", {}, [localizeText(wDef.name)]),
                                    el("span", "cc-inv-dps-pill ol-thin", {}, [`×${mult.dpsMul.toFixed(2)}`]),
                                ]),
                                el("div", "cc-inv-wear-row", {}, [
                                    el("span", "cc-inv-tier ol-thin", { style: `color:${tier.color}` }, [
                                        `${localizeText(tier.shortName)} ${formatWearFloat(inst.wear).slice(0, 6)}`,
                                    ]),
                                    ...(statusTags.length ? [el("div", "cc-inv-tags", {}, statusTags)] : []),
                                ]),
                                miniBar,
                            ]),
                        ]),
                        el("div", "cc-inv-foot", {}, [lockBtn, disBtn]),
                    ],
                );
                if (canPick) {
                    card.addEventListener("click", () => toggleSelect(inst));
                }
                return card;
            });
            gridNode = el("div", "cc-inv-grid", {}, cards);
        }

        host.replaceChildren(tradeUpBench, vaultBar, gridNode);
    };

    return { render, clearSelection };
}
