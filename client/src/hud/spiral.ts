import { RARITIES, WEAPON_BY_ID, type Rarity, type WeaponId } from "../../../shared/src";
import { WEAPON_AFFINITIES } from "../../../shared/src/catalog/affinities";
import { PERKS, SPIRAL_GUNS, isSpiralBossWave, pickCount, startOptions } from "../../../shared/src/catalog/spiral";
import type { SpiralAction, SpiralState } from "../../../shared/src/spiral";
import { account, refreshAccount } from "../account";
import { elementBorder, elementFill, getElementIconSvg } from "../elements/icons";
import { formatKillerName, localizeText, t } from "../i18n";
import { spiralReasonText, st } from "../i18n/spiral";
import type { DiepNetClient } from "../net/client";
import { isSpiralIslandPhase, isSpiralRoom, type WorldState } from "../protocol/state";
import { isSpiralUnlocked, spiralChapterProgress } from "../render/spiralMap";
import { resolveZoneId } from "../render/zoneTheme";
import { closeButton, el, isTouch, noFocus, setShown, setStyle, setText, shade, toggleClass } from "../ui/arena/dom";
import { BarFill } from "../ui/components/bar";
import { createBarrelCell } from "../ui/components/barrelCell";
import { renderKeywordNodes } from "../ui/components/keywordText";
import { DASH_ICON_SVG, talentLineIcon } from "../ui/components/talentIcons";
import { getEffectIconSvg } from "./effectIcons";
import { SpiralWaveHud } from "./spiralWaveHud";

const LEAVE_CONFIRM_MS = 3200;
const TRANSITION_TIMEOUT_MS = 12_000;
const ACCOUNT_REFRESH_GAP_MS = 1500;
const SPIRAL_READY_TIMEOUT_MS = 20_000;
const SPIRAL_PICK_TIMEOUT_MS = 20_000;

export interface SpiralLootItem {
    readonly kind: string;
    readonly rarity: number;
    count: number;
}

export interface GroupedPerk {
    readonly id: string;
    readonly count: number;
}

interface PendingTransition {
    readonly kind: "redirect" | "return";
    readonly startedAt: number;
    readonly playerName: string;
    readonly loadout: string;
    readonly returnReason?: SpiralState["reason"];
    spawned: boolean;
}

export type PerkCategory = "offense" | "survival" | "elemental";

const PERK_CATEGORY: Readonly<Record<string, PerkCategory>> = {
    // Ballistics & Offense (6)
    twin_fan: "offense",
    seeker_pod: "offense",
    rail_velocity: "offense",
    shatter_blast: "offense",
    execution_mark: "offense",
    pierce_tempo: "offense",
    // Survival & Tempo (6)
    aegis_shell: "survival",
    kinetic_siphon: "survival",
    bastion_plating: "survival",
    slipstream: "survival",
    shock_repulse: "survival",
    medic_pulse: "survival",
    // Elemental & Reaction Mastery (6)
    elemental_catalyst: "elemental",
    frost_shatter: "elemental",
    voltaic_chain: "elemental",
    ember_trail: "elemental",
    verdant_bloom: "elemental",
    prismatic_surge: "elemental",
};

const CATEGORY_COLORS: Readonly<Record<PerkCategory, string>> = {
    offense: "#d45b4a",
    survival: "#34a369",
    elemental: "#845fd4",
};

const FALLBACK_PERK_COLOR = "#3a8ec4";

const svg24 = (body: string): string =>
    `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${body}</svg>`;

const FALLBACK_PERK_ICON = svg24(
    '<path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" d="M12 12c0-1.4 1.3-2.4 2.6-2.2 2 .3 3 2.5 2.4 4.4-.9 2.7-4 4-6.6 3-3.5-1.3-5-5.4-3.6-8.8C8.4 4.6 13.2 3 17 4.7"/>'
);

/** 18 distinct flat white silhouettes matching each Spiral perk (reuses existing icons + concise 24x24 paths). */
const PERK_ICONS: Readonly<Record<string, string>> = {
    // --- Offense (6) ---
    // Fan Volley: three diverging flanking bolts
    twin_fan: svg24(
        '<path fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" d="M12 19.2V5.2M12 19.2 5.4 8M12 19.2 18.6 8"/><circle cx="12" cy="5.2" r="2.2" fill="currentColor"/><circle cx="5.4" cy="8" r="2" fill="currentColor"/><circle cx="18.6" cy="8" r="2" fill="currentColor"/>'
    ),
    // Seeker Salvo: homing lock reticle
    seeker_pod: getEffectIconSvg("track"),
    // Rail Accelerator: high-velocity projectile with wake
    rail_velocity: talentLineIcon("bulletSpeed"),
    // Shatter Detonation: 8-point radial blast burst
    shatter_blast: svg24(
        '<polygon fill="currentColor" points="12,2.4 14.3,8.1 20.1,5.9 16.3,11 21.6,14.2 15.4,15 16.4,21.2 12,16.7 7.6,21.2 8.6,15 2.4,14.2 7.7,11 3.9,5.9 9.7,8.1"/>'
    ),
    // Finisher's Mark: Deathmark diamond cross
    execution_mark: getEffectIconSvg("deathmark"),
    // Breacher Cadence: Shieldbreaker slashed shield
    pierce_tempo: getEffectIconSvg("shieldbreaker"),

    // --- Survival (6) ---
    // Emergency Aegis: protective barrier canopy over core
    aegis_shell: svg24(
        '<path fill="currentColor" d="M3.6 13.4A9 9 0 0 1 20.4 13.4L17.6 15.6A5.6 5.6 0 0 0 6.4 15.6Z"/><path fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" d="M6.4 7.2A9.4 9.4 0 0 1 17.6 7.2"/><circle cx="12" cy="17.5" r="2.8" fill="currentColor"/>'
    ),
    // Kinetic Siphon: twin curved energy-drain arrows around core
    kinetic_siphon: svg24(
        '<path fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" d="M18.6 9A7.4 7.4 0 0 0 6.2 7.4M5.4 15A7.4 7.4 0 0 0 17.8 16.6"/><polyline fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" points="15.2,9.2 18.8,9.2 18.8,5.6"/><polyline fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" points="8.8,14.8 5.2,14.8 5.2,18.4"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/>'
    ),
    // Bastion Plating: armored defense crest
    bastion_plating: getEffectIconSvg("defense"),
    // Slipstream Drive: dash slipstream chevrons
    slipstream: DASH_ICON_SVG,
    // Repulse Pulse: outward concentric shockwave arcs
    shock_repulse: svg24(
        '<circle cx="12" cy="12" r="2.8" fill="currentColor"/><path fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" d="M8 7.8a5.9 5.9 0 0 0 0 8.4M16 7.8a5.9 5.9 0 0 1 0 8.4M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14"/>'
    ),
    // Field Resonance: medical repair cross inside circular field ring
    medic_pulse: svg24(
        '<circle cx="12" cy="12" r="9.1" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="3.8 2.4"/><path fill="currentColor" d="M10.2 6.8h3.6v3.4h3.4v3.6h-3.4v3.4h-3.6v-3.4H6.8v-3.6h3.4Z"/>'
    ),

    // --- Elemental (6) ---
    // Elemental Catalyst: tri-node elemental reaction triad
    elemental_catalyst: svg24(
        '<polygon fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" points="12,4.8 18.6,16.8 5.4,16.8"/><circle cx="12" cy="4.8" r="2.5" fill="currentColor"/><circle cx="18.6" cy="16.8" r="2.5" fill="currentColor"/><circle cx="5.4" cy="16.8" r="2.5" fill="currentColor"/><circle cx="12" cy="12.8" r="2.1" fill="currentColor"/>'
    ),
    // Frost Shatter: real Ice crystal glyph
    frost_shatter: getElementIconSvg("ice"),
    // Voltaic Conduit: real Lightning bolt glyph
    voltaic_chain: getElementIconSvg("lightning"),
    // Scorching Wake: real Fire flame glyph
    ember_trail: getElementIconSvg("fire"),
    // Verdant Bloom: real Grass sprout glyph
    verdant_bloom: getElementIconSvg("grass"),
    // Prismatic Surge: 4-way radiant prism star with 4 corner bolts
    prismatic_surge: svg24(
        '<polygon fill="currentColor" points="12,2.2 14.5,9.5 21.8,12 14.5,14.5 12,21.8 9.5,14.5 2.2,12 9.5,9.5"/><circle cx="5.8" cy="5.8" r="1.7" fill="currentColor"/><circle cx="18.2" cy="5.8" r="1.7" fill="currentColor"/><circle cx="18.2" cy="18.2" r="1.7" fill="currentColor"/><circle cx="5.8" cy="18.2" r="1.7" fill="currentColor"/>'
    ),
};

export function perkCategory(id: string): PerkCategory | null {
    return Object.prototype.hasOwnProperty.call(PERK_CATEGORY, id) ? PERK_CATEGORY[id] : null;
}

export function perkColor(id: string): { face: string; dark: string } {
    const cat = perkCategory(id);
    const face = cat ? CATEGORY_COLORS[cat] : FALLBACK_PERK_COLOR;
    return { face, dark: shade(face) };
}

export function perkIconSvg(id: string): string {
    return Object.prototype.hasOwnProperty.call(PERK_ICONS, id) ? PERK_ICONS[id] : FALLBACK_PERK_ICON;
}

export function groupPicks(picks: readonly string[] | undefined): GroupedPerk[] {
    if (!picks || picks.length === 0) return [];
    const order: GroupedPerk[] = [];
    const map = new Map<string, { id: string; count: number }>();
    for (const id of picks) {
        const cur = map.get(id);
        if (cur) cur.count++;
        else {
            const entry = { id, count: 1 };
            map.set(id, entry);
            order.push(entry);
        }
    }
    return order;
}

export function mergeRunLoot(
    target: SpiralLootItem[],
    incoming: readonly { kind: string; rarity: number; count: number }[] | undefined
): SpiralLootItem[] {
    if (!incoming || incoming.length === 0) return target;
    for (const item of incoming) {
        if (!item || !item.kind || item.count <= 0) continue;
        const existing = target.find((x) => x.kind === item.kind && x.rarity === item.rarity);
        if (existing) existing.count += item.count;
        else target.push({ kind: item.kind, rarity: item.rarity, count: item.count });
    }
    target.sort((a, b) => b.rarity - a.rarity || a.kind.localeCompare(b.kind));
    return target;
}

export function remainCountdownMs(ms: number | undefined, receivedAtMs: number, now: number): number {
    if (ms === undefined || !Number.isFinite(ms) || ms <= 0) return 0;
    return Math.max(0, ms - Math.max(0, now - receivedAtMs));
}

/** Progress ratio against the real phase duration (20s), expanding denominator only if server sends > defaultTotalMs. */
export function countdownProgress(
    remMs: number,
    reportedMs: number | undefined,
    defaultTotalMs = SPIRAL_PICK_TIMEOUT_MS
): number {
    const totalMs = Math.max(defaultTotalMs, reportedMs !== undefined && Number.isFinite(reportedMs) ? reportedMs : 0);
    if (totalMs <= 0 || !Number.isFinite(remMs) || remMs <= 0) return 0;
    return Math.max(0, Math.min(1, remMs / totalMs));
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

/** Snaps any typed wave number to the highest unlocked start checkpoint `<= raw` (clamped within `options`). */
export function snapStartWave(raw: number, options: readonly number[]): number {
    const list = options.length > 0 ? options : [1];
    if (!Number.isFinite(raw) || raw <= list[0]) return list[0];
    let best = list[0];
    for (let i = 0; i < list.length; i++) {
        if (list[i] <= raw) best = list[i];
        else break;
    }
    return best;
}

export interface PickDisplayInfo {
    readonly catchup: boolean;
    readonly turn: number;
    readonly waitingMates: boolean;
    readonly picksCount: number;
}

/**
 * Resolves perk-pick header state strictly from the explicit `spiral.catchup` boolean
 * and server-assigned `turn`, avoiding false catch-up labels on normal wave clears
 * and off-by-one ordinals while waiting for teammates.
 */
export function resolvePickDisplay(
    spiral: Pick<SpiralState, "wave" | "turn" | "catchup" | "picks" | "choices">
): PickDisplayInfo {
    const waitingMates = !spiral.choices || spiral.choices.length === 0;
    const picksCount = spiral.picks?.length ?? 0;
    const catchup = spiral.catchup === true;
    const turn = spiral.turn && spiral.turn > 0
        ? spiral.turn
        : waitingMates
            ? Math.max(1, picksCount)
            : picksCount + 1;
    return { catchup, turn, waitingMates, picksCount };
}

export type SpiralTransitionOutcome =
    | "pending"
    | "arrived_redirect"
    | "arrived_return"
    | "respawn_fields"
    | "cancelled_redirect"
    | "failed";

export function resolveTransitionOutcome(args: {
    readonly kind: "redirect" | "return";
    readonly spiralRoom: boolean;
    readonly alive: boolean;
    readonly inFields: boolean;
    readonly hasArena: boolean;
    readonly accepted?: boolean;
    readonly spiralPhase: SpiralState["phase"] | undefined;
    readonly spawned?: boolean;
    readonly hasOwnedLoadout?: boolean;
    readonly timedOut: boolean;
    readonly failed: boolean;
}): SpiralTransitionOutcome {
    if (args.kind === "redirect" && (args.spiralRoom || (args.alive && isSpiralIslandPhase(args.spiralPhase)))) {
        return "arrived_redirect";
    }
    if (args.kind === "return" && args.alive && !args.spiralRoom && args.inFields) {
        return "arrived_return";
    }
    const inNormalFields =
        !args.spiralRoom &&
        (args.accepted ?? true) &&
        args.hasArena &&
        args.inFields;
    if (args.kind === "redirect" && inNormalFields) {
        if (args.alive) return "cancelled_redirect";
        if (args.timedOut || args.failed) return "failed";
        if (!args.spawned) {
            return args.hasOwnedLoadout ? "respawn_fields" : "cancelled_redirect";
        }
        return "pending";
    }
    if (args.timedOut || args.failed) return "failed";
    return "pending";
}

function formatPerkName(id: string): string {
    const def = PERKS[id];
    return def ? localizeText(def.name) : id;
}

function formatPerkDescription(id: string): string {
    const def = PERKS[id];
    return def ? localizeText(def.description) : "";
}

function makeLootTile(item: { readonly kind: string; readonly rarity: number; readonly count: number }): HTMLElement {
    const rarity = Math.max(0, Math.min(RARITIES.length - 1, Math.floor(item.rarity))) as Rarity;
    if (Object.prototype.hasOwnProperty.call(WEAPON_BY_ID, item.kind)) {
        return createBarrelCell({
            kind: item.kind as WeaponId,
            rarity,
            count: item.count,
            named: true,
            extraClass: "sp-loot-cell",
        });
    }
    const { color } = RARITIES[rarity] ?? RARITIES[0];
    const cell = el("div", "ct-cell sp-loot-cell sp-loot-fallback", {
        role: "img",
        "data-stack": item.kind,
        "data-rarity": rarity,
        "aria-label": `${item.kind} x${item.count}`,
    }, [
        el("span", "sp-loot-fallback-code ol-thin", {}, [item.kind.slice(0, 3).toUpperCase()]),
        el("span", "ct-cell-lbl ol-thin", {}, [item.kind]),
        ...(item.count > 1 ? [el("span", "ct-cell-qty ol-thin", {}, [`×${item.count}`])] : []),
    ]);
    cell.style.setProperty("--rc", color);
    cell.style.setProperty("--rd", shade(color));
    return cell;
}

function makeExclusiveChip(gun: { readonly kind: string; readonly wave: number }): HTMLElement {
    const known = Object.prototype.hasOwnProperty.call(WEAPON_BY_ID, gun.kind);
    const displayName = known ? localizeText(WEAPON_BY_ID[gun.kind as WeaponId].name) : gun.kind;
    const elem = Object.prototype.hasOwnProperty.call(WEAPON_AFFINITIES, gun.kind)
        ? WEAPON_AFFINITIES[gun.kind].element
        : null;
    const dot = el("span", "sp-gun-dot", { "aria-hidden": "true" });
    if (elem) {
        dot.style.setProperty("--ec", elementFill(elem));
        dot.style.setProperty("--ed", elementBorder(elem));
    }
    return el("div", "sp-gun-chip is-active", {
        "data-spiral-gun": gun.kind,
        "data-gun-wave": String(gun.wave),
    }, [
        el("div", "sp-gun-meta", {}, [
            dot,
            el("span", "sp-gun-wave ol-thin", {}, [st("spiral.exclusiveWaveShort", { wave: gun.wave })]),
        ]),
        el("span", "sp-gun-name ol-thin", {}, [displayName]),
    ]);
}

export interface SpiralHudHost {
    readonly playerName: () => string;
    readonly activeLoadoutId: () => string;
    readonly closeGamePanels: () => void;
    readonly isInputBlocked: () => boolean;
    readonly onModalOpen?: () => void;
}

/**
 * Complete Deep Spiral client UI & state coordinator:
 * - Dock inspection, starting-wave picker (`startOptions`), crew readiness, and timeout countdown
 * - One-shot `redirect` / `return` reconnect to `expedition/fields` with sailing transition veil
 * - In-island wave HUD, active perks drawer, and 3-choice & wave-skip catch-up perk modal
 * - Spectating bar while fallen, 2-click leave confirmation, and full run settlement screen (`over`)
 */
export class SpiralHud {
    public readonly root: HTMLElement;
    /** Placed under the minimap inside `ArenaHud.tr` while inside the Spiral island. */
    private readonly minimapName = el("span", "sp-minimap-name ol");
    private readonly minimapMeta = el("span", "sp-minimap-meta ol-thin");
    public readonly minimapSub = el("div", "sp-minimap-sub", { hidden: true }, [this.minimapName, this.minimapMeta]);
    /** Sailing transition veil shown during `redirect` / `return` reconnects. */
    public readonly veil: HTMLElement;

    // Top-center in-island HUD bar + transient alert + active perks drawer
    public readonly topBar: HTMLElement;
    public readonly alertBar = el("div", "sp-alert-bar ol-thin", { hidden: true, role: "alert" });
    public readonly waveHud = new SpiralWaveHud();
    private readonly crewDots = el("div", "sp-crew-dots", { hidden: true });
    private readonly perksBtn: HTMLButtonElement;
    private readonly perksDrawer: HTMLElement;
    private readonly perksDrawerTitle = el("div", "sp-perks-head ol-thin");
    private readonly perksDrawerList = el("div", "sp-perks-list");

    // Waiting card (in-island gathering before first wave)
    private readonly waitingCard: HTMLElement;
    private readonly waitingTitle = el("div", "sp-wait-title ol");
    private readonly waitingSub = el("div", "sp-wait-sub ol-thin");
    private readonly waitingList = el("div", "sp-member-list");
    private readonly waitingLeaveBtn: HTMLButtonElement;

    // Spectating bar (fallen inside Spiral while wave continues)
    private readonly spectateBar: HTMLElement;
    private readonly spectateBadge = el("span", "sp-spec-badge ol");
    private readonly spectateRespawn = el("span", "sp-spec-respawn ol");
    private readonly spectateKiller = el("span", "sp-spec-killer ol-thin", { hidden: true });
    private readonly spectateAlive = el("span", "sp-spec-alive ol-thin");
    private readonly spectateLeaveBtn: HTMLButtonElement;

    // Dock / Ready modal (used in Fields before entering Spiral)
    private readonly dockWrap: HTMLElement;
    private readonly dockPanel: HTMLElement;
    private readonly dockTitle = el("h2", "sp-modal-title ol");
    private readonly dockBest = el("span", "sp-best-pill ol-thin");
    private readonly dockRefreshBtn: HTMLButtonElement;
    private readonly dockCloseBtn: HTMLButtonElement;
    private readonly dockReason = el("div", "sp-reason-box ol-thin", { hidden: true, role: "status" });
    private readonly dockBody = el("div", "sp-dock-body ct-scroll");
    private readonly dockWaveCard = el("section", "sp-wave-card");
    private readonly dockStartLabel = el("div", "sp-sec-label ol-thin");
    private readonly dockStartNote = el("div", "sp-sec-note ol-thin");
    private readonly dockWavePrevBtn: HTMLButtonElement;
    private readonly dockWaveNextBtn: HTMLButtonElement;
    private readonly dockWaveInputLabel = el("span", "sp-wave-input-lbl ol-thin");
    private readonly dockWaveInput = el("input", "sp-wave-input ol", {
        type: "number",
        min: "1",
        step: "1",
        inputmode: "numeric",
    });
    private readonly dockWaveCap = el("span", "sp-wave-cap ol-thin");
    private readonly dockWaveInputWrap: HTMLElement;
    private readonly dockWaveScrubberRow: HTMLElement;
    private readonly dockWaveScrubberFill = el("div", "sp-wave-scrubber-fill");
    private readonly dockWaveScrubberThumb = el("div", "sp-wave-scrubber-thumb");
    private readonly dockWaveSlider = el("input", "sp-wave-slider", {
        type: "range",
        min: "1",
        max: "1",
        step: "1",
        value: "1",
    });
    private readonly dockWaveMaxBound = el("span", "sp-wave-bound ol-thin", {}, ["1"]);
    private readonly dockWavePresetsLbl = el("span", "sp-wave-presets-lbl ol-thin");
    private readonly dockWaveCustomTag = el("span", "sp-wave-custom-tag ol-thin is-off");
    private readonly dockWaveRow = el("div", "sp-wave-options", { role: "radiogroup" });
    private readonly dockBriefPerks = el("span", "sp-brief-tag ol-thin");
    private readonly dockBriefTier = el("span", "sp-brief-tag ol-thin");
    private readonly dockBriefLoot = el("span", "sp-brief-note ol-thin");
    private readonly dockGunsWrap = el("section", "sp-guns-wrap");
    private readonly dockGunsTitle = el("div", "sp-sec-label ol-thin");
    private readonly dockGunsMeta = el("div", "sp-sec-note ol-thin");
    private readonly dockGunsList = el("div", "sp-guns-list");
    private readonly dockCrewWrap = el("section", "sp-crew-wrap");
    private readonly dockCrewTitle = el("div", "sp-sec-label ol-thin");
    private readonly dockCrewList = el("div", "sp-member-list is-dock-crew");
    private readonly dockRules = el("div", "sp-rules-note ol-thin");
    private readonly readyBanner = el("div", "sp-ready-banner", { hidden: true });
    private readonly readyWaveText = el("div", "sp-ready-wave ol");
    private readonly readyTimerText = el("div", "sp-ready-timer ol-thin");
    private readonly readyBarFill = new BarFill(1, "#3ea8db", true);
    private readonly readyBarTrack: HTMLElement;
    private readonly dockSailBtn: HTMLButtonElement;
    private readonly dockConfirmBtn: HTMLButtonElement;
    private readonly dockCancelBtn: HTMLButtonElement;
    private readonly dockDismissBtn: HTMLButtonElement;

    // Perk pick modal (`phase === "pick"`)
    private readonly pickWrap: HTMLElement;
    private readonly pickPanel: HTMLElement;
    private readonly pickTitle = el("h2", "sp-modal-title ol");
    private readonly pickSub = el("div", "sp-pick-sub ol-thin");
    private readonly pickCrewPill = el("span", "sp-crew-pill ol-thin", { hidden: true });
    private readonly pickTimer = el("span", "sp-timer-pill ol-thin");
    private readonly pickBarFill = new BarFill(1, "#3ea8db", true);
    private readonly pickBarTrack: HTMLElement;
    private readonly pickGrid = el("div", "sp-pick-grid");
    private readonly pickHint = el("div", "sp-pick-hint ol-thin");
    private readonly pickWaitBox = el("div", "sp-pick-wait", { hidden: true });
    private readonly pickWaitMsg = el("div", "sp-pick-wait-msg ol");
    private readonly pickWaitList = el("div", "sp-member-list");
    private readonly pickOwnedBar = el("div", "sp-owned-strip", { hidden: true });

    // Over / Settlement modal (`phase === "over"`)
    private readonly overWrap: HTMLElement;
    private readonly overPanel: HTMLElement;
    private readonly overTitle = el("h2", "sp-modal-title ol");
    private readonly overNewBest = el("span", "sp-new-best ol-thin", { hidden: true });
    private readonly overReason = el("div", "sp-over-reason ol-thin");
    private readonly overWaveVal = el("b", "ol");
    private readonly overWaveLbl = el("span", "ol-thin");
    private readonly overBestVal = el("b", "ol");
    private readonly overBestLbl = el("span", "ol-thin");
    private readonly overPerksVal = el("b", "ol");
    private readonly overPerksLbl = el("span", "ol-thin");
    private readonly overCrewList = el("div", "sp-member-list");
    private readonly overPerksList = el("div", "sp-owned-strip");
    private readonly overLootTitle = el("div", "sp-sec-label ol-thin");
    private readonly overXpLbl = el("span", "sp-over-xp-lbl ol-thin");
    private readonly overXpVal = el("b", "sp-over-xp-val ol-thin");
    private readonly overXpRow = el("div", "sp-over-xp-row", { hidden: true }, [this.overXpLbl, this.overXpVal]);
    private readonly overLootGrid = el("div", "sp-over-loot-grid");
    private readonly overLootEmpty = el("div", "sp-over-loot-empty ol-thin", { hidden: true });
    private readonly overLootSaved = el("div", "sp-rules-note ol-thin");
    private readonly overReturnBtn: HTMLButtonElement;

    // Sailing transition veil content
    private readonly veilTitle = el("div", "sp-veil-title ol");
    private readonly veilSub = el("div", "sp-veil-sub ol-thin");

    // Runtime state
    private dockOpen = false;
    private awaitingInspect = false;
    private perksDrawerOpen = false;
    private selectedWave = 1;
    private submittedTurn: number | undefined;
    private returnSent = false;
    private lastRevision = -1;
    private lastTriggerKey = "";
    private inIslandRun = false;
    private entryBest = 0;
    private runLoot: SpiralLootItem[] = [];
    private leaveConfirmUntil = 0;
    private lastAccountRefresh = -ACCOUNT_REFRESH_GAP_MS;
    private pending: PendingTransition | null = null;
    private reconnectingIslandUntil = 0;
    private wasModalBlocking = false;
    private lastDockSig = "";
    private lastDockOptsSig = "";
    private lastPickSig = "";
    private lastOverSig = "";
    private lastWaitSig = "";
    private lastTopSig = "";
    private lastBarHeight = -1;
    private lastSpecHeight = -1;
    private lastBarMeasureKey = "";
    private lastSpecMeasureKey = "";

    public constructor(
        private readonly net: DiepNetClient,
        private readonly host: SpiralHudHost
    ) {
        // Top-center wave HUD
        this.perksBtn = el("button", "sp-perks-btn ol-thin", { type: "button", "aria-expanded": "false" });
        noFocus(this.perksBtn);
        this.perksBtn.addEventListener("click", () => {
            this.perksDrawerOpen = !this.perksDrawerOpen;
            this.syncPerksDrawer();
        });
        this.topBar = el("div", "sp-top-bar", { hidden: true }, [
            this.waveHud.sceneTitle,
            el("div", "sp-wave-row", {}, [
                this.waveHud.capsuleWrap,
                el("div", "sp-wave-tools", {}, [this.crewDots, this.perksBtn]),
            ]),
            this.waveHud.cardsRow,
        ]);
        this.perksDrawer = el("section", "sp-perks-drawer", { hidden: true }, [
            this.perksDrawerTitle,
            this.perksDrawerList,
        ]);

        // Waiting card
        this.waitingLeaveBtn = el("button", "ab ab-red sp-leave-btn", { type: "button" });
        noFocus(this.waitingLeaveBtn);
        this.waitingLeaveBtn.addEventListener("click", () => this.handleLeaveClick());
        this.waitingCard = el("section", "sp-wait-card", { hidden: true, role: "status" }, [
            el("div", "sp-wait-head", {}, [this.waitingTitle, this.waitingSub]),
            this.waitingList,
            el("div", "sp-wait-foot", {}, [this.waitingLeaveBtn]),
        ]);

        // Spectating bar
        this.spectateLeaveBtn = el("button", "ab ab-red sp-spec-leave", { type: "button" });
        noFocus(this.spectateLeaveBtn);
        this.spectateLeaveBtn.addEventListener("click", () => this.handleLeaveClick());
        this.spectateBar = el("section", "sp-spec-bar", { hidden: true, role: "status" }, [
            this.spectateBadge,
            el("div", "sp-spec-info", {}, [this.spectateRespawn, this.spectateKiller, this.spectateAlive]),
            this.spectateLeaveBtn,
        ]);

        // Dock / Ready modal
        this.dockRefreshBtn = el("button", "ab ab-gray sp-small-btn", { type: "button" });
        noFocus(this.dockRefreshBtn);
        this.dockRefreshBtn.addEventListener("click", () => this.send({ action: "inspect" }));

        const applyWaveValue = (raw: number, syncField: boolean) => {
            const maxStart = Math.max(1, Math.floor(this.net.state.spiral?.maxStart ?? 1));
            const next = Math.max(1, Math.min(maxStart, Math.floor(raw)));
            const changed = next !== this.selectedWave;
            this.selectedWave = next;
            if (syncField) {
                this.dockWaveInput.value = String(next);
            }
            if (changed || syncField) {
                this.lastDockSig = "";
                this.renderDockModal(this.net.state, performance.now());
            }
        };
        const commitWaveInput = () => {
            const raw = Number.parseInt(this.dockWaveInput.value.trim(), 10);
            if (Number.isFinite(raw)) {
                applyWaveValue(raw, true);
            } else {
                this.dockWaveInput.value = String(this.selectedWave);
                this.lastDockSig = "";
                this.renderDockModal(this.net.state, performance.now());
            }
        };
        this.dockWaveInput.addEventListener("input", () => {
            const trimmed = this.dockWaveInput.value.trim();
            if (!trimmed) return;
            const raw = Number.parseInt(trimmed, 10);
            if (!Number.isFinite(raw)) return;
            applyWaveValue(raw, false);
        });
        this.dockWaveInput.addEventListener("change", () => commitWaveInput());
        this.dockWaveInput.addEventListener("blur", () => commitWaveInput());
        this.dockWaveInput.addEventListener("keydown", (e) => {
            e.stopPropagation();
            if (e.key === "-" || e.key === "+" || e.key === "." || e.key === "e" || e.key === "E") {
                e.preventDefault();
                return;
            }
            if (e.key === "Enter") {
                e.preventDefault();
                commitWaveInput();
                this.dockWaveInput.blur();
            } else if (e.key === "Escape") {
                e.preventDefault();
                this.dockWaveInput.value = String(this.selectedWave);
                this.dockWaveInput.blur();
            }
        });

        this.dockWavePrevBtn = el("button", "sp-wave-step ol", { type: "button" }, ["−"]);
        noFocus(this.dockWavePrevBtn);
        this.dockWavePrevBtn.addEventListener("click", () => applyWaveValue(this.selectedWave - 1, true));

        this.dockWaveNextBtn = el("button", "sp-wave-step ol", { type: "button" }, ["+"]);
        noFocus(this.dockWaveNextBtn);
        this.dockWaveNextBtn.addEventListener("click", () => applyWaveValue(this.selectedWave + 1, true));

        this.dockWaveSlider.addEventListener("input", () => {
            const raw = Number.parseInt(this.dockWaveSlider.value, 10);
            if (Number.isFinite(raw)) applyWaveValue(raw, true);
        });

        this.dockWaveInputWrap = el("label", "sp-wave-field", {}, [
            this.dockWaveInputLabel,
            this.dockWaveInput,
            this.dockWaveCap,
        ]);
        const waveCtrl = el("div", "sp-wave-ctrl", {}, [
            this.dockWavePrevBtn,
            this.dockWaveInputWrap,
            this.dockWaveNextBtn,
        ]);
        this.dockWaveScrubberRow = el("div", "sp-wave-scrubber-row", {}, [
            el("span", "sp-wave-bound ol-thin", {}, ["1"]),
            el("div", "sp-wave-scrubber", {}, [
                el("div", "sp-wave-scrubber-track", {}, [this.dockWaveScrubberFill]),
                this.dockWaveScrubberThumb,
                this.dockWaveSlider,
            ]),
            this.dockWaveMaxBound,
        ]);
        const wavePresets = el("div", "sp-wave-presets", {}, [
            el("div", "sp-wave-presets-head", {}, [this.dockWavePresetsLbl, this.dockWaveCustomTag]),
            this.dockWaveRow,
        ]);
        const waveBrief = el("div", "sp-wave-brief", {}, [
            el("div", "sp-brief-tags", {}, [this.dockBriefPerks, this.dockBriefTier]),
            this.dockBriefLoot,
        ]);
        this.dockWaveCard.append(
            el("div", "sp-wave-top", {}, [
                el("div", "sp-wave-head-text", {}, [this.dockStartLabel, this.dockStartNote]),
                waveCtrl,
            ]),
            this.dockWaveScrubberRow,
            wavePresets,
            waveBrief
        );

        this.dockCloseBtn = closeButton("sp-close-btn", () => this.closeDock());
        this.readyBarTrack = el("div", "sp-progress-track", {}, [this.readyBarFill.root]);
        this.readyBanner.append(
            el("div", "sp-ready-row", {}, [this.readyWaveText, this.readyTimerText]),
            this.readyBarTrack
        );
        this.dockGunsWrap.append(
            el("div", "sp-sec-head", {}, [this.dockGunsTitle, this.dockGunsMeta]),
            this.dockGunsList
        );
        this.dockCrewWrap.append(this.dockCrewTitle, this.dockCrewList);
        this.dockBody.append(
            this.dockReason,
            this.readyBanner,
            this.dockWaveCard,
            this.dockGunsWrap,
            this.dockCrewWrap,
            this.dockRules
        );

        this.dockSailBtn = el("button", "ab ab-green sp-primary-btn", { type: "button" });
        noFocus(this.dockSailBtn);
        this.dockSailBtn.addEventListener("click", () => {
            const s = this.net.state.spiral;
            if (!s || !s.unlocked || !s.leader) return;
            const opts = this.safeStartOptions(s.maxStart);
            const wave = clampSelectedWave(this.selectedWave, opts, s.wave);
            this.send({ action: "start", wave });
        });

        this.dockConfirmBtn = el("button", "ab ab-green sp-primary-btn", { type: "button", hidden: true });
        noFocus(this.dockConfirmBtn);
        this.dockConfirmBtn.addEventListener("click", () => this.send({ action: "ready" }));

        this.dockCancelBtn = el("button", "ab ab-red sp-cancel-btn", { type: "button", hidden: true });
        noFocus(this.dockCancelBtn);
        this.dockCancelBtn.addEventListener("click", () => this.send({ action: "cancel" }));

        this.dockDismissBtn = el("button", "ab ab-gray sp-dismiss-btn", { type: "button" });
        noFocus(this.dockDismissBtn);
        this.dockDismissBtn.addEventListener("click", () => this.closeDock());

        this.dockPanel = el("section", "sp-modal ct-window ct-win-m sp-dock-modal", { role: "dialog", "aria-modal": "true" }, [
            el("header", "sp-modal-head", {}, [
                el("div", "sp-modal-head-left", {}, [this.dockTitle, this.dockBest]),
                el("div", "sp-modal-head-right", {}, [this.dockRefreshBtn, this.dockCloseBtn]),
            ]),
            this.dockBody,
            el("footer", "sp-modal-foot", {}, [
                this.dockDismissBtn,
                this.dockCancelBtn,
                this.dockConfirmBtn,
                this.dockSailBtn,
            ]),
        ]);
        this.dockWrap = el("div", "sp-overlay sp-dock-wrap", { hidden: true }, [this.dockPanel]);
        this.dockWrap.addEventListener("click", (e) => {
            if (e.target === this.dockWrap && this.net.state.spiral?.phase !== "ready") this.closeDock();
        });

        // Perk pick modal
        this.pickBarTrack = el("div", "sp-progress-track", {}, [this.pickBarFill.root]);
        this.pickWaitBox.append(this.pickWaitMsg, this.pickWaitList);
        const pickBody = el("div", "sp-pick-body ct-scroll", {}, [
            this.pickBarTrack,
            this.pickGrid,
            this.pickHint,
            this.pickWaitBox,
        ]);
        this.pickPanel = el("section", "sp-modal ct-window ct-win-l sp-pick-modal", { role: "dialog", "aria-modal": "true" }, [
            el("header", "sp-modal-head", {}, [
                el("div", "sp-modal-head-left", {}, [this.pickTitle, this.pickSub]),
                el("div", "sp-modal-head-right", {}, [this.pickCrewPill, this.pickTimer]),
            ]),
            pickBody,
            el("footer", "sp-pick-foot", {}, [this.pickOwnedBar]),
        ]);
        this.pickWrap = el("div", "sp-overlay sp-pick-wrap", { hidden: true }, [this.pickPanel]);

        // Settlement (`over`) modal
        this.overReturnBtn = el("button", "ab ab-blue sp-primary-btn", { type: "button" });
        noFocus(this.overReturnBtn);
        this.overReturnBtn.addEventListener("click", () => {
            if (this.returnSent) return;
            if (this.send({ action: "return" })) {
                this.returnSent = true;
                this.overReturnBtn.disabled = true;
            }
        });

        const statTile = (val: HTMLElement, lbl: HTMLElement) => el("div", "sp-stat-tile", {}, [lbl, val]);
        const overBody = el("div", "sp-over-body ct-scroll", {}, [
            this.overReason,
            el("div", "sp-stat-row", {}, [
                statTile(this.overWaveVal, this.overWaveLbl),
                statTile(this.overBestVal, this.overBestLbl),
                statTile(this.overPerksVal, this.overPerksLbl),
            ]),
            this.overCrewList,
            this.overPerksList,
            this.overLootTitle,
            this.overXpRow,
            this.overLootGrid,
            this.overLootEmpty,
            this.overLootSaved,
        ]);
        this.overPanel = el("section", "sp-modal ct-window ct-win-m sp-over-modal", { role: "dialog", "aria-modal": "true" }, [
            el("header", "sp-modal-head", {}, [
                el("div", "sp-modal-head-left", {}, [this.overTitle, this.overNewBest]),
            ]),
            overBody,
            el("footer", "sp-modal-foot", {}, [this.overReturnBtn]),
        ]);
        this.overWrap = el("div", "sp-overlay sp-over-wrap", { hidden: true }, [this.overPanel]);

        // Sailing transition veil
        const emblem = el("div", "sp-veil-emblem", { "aria-hidden": "true" });
        emblem.innerHTML =
            '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="20" fill="#375978" stroke="#1b242c" stroke-width="3"/><path fill="none" stroke="#dceeff" stroke-width="3.6" stroke-linecap="round" d="M24 24c0-2.6 2.4-4.5 4.8-4 3.6.7 5.4 4.6 4.2 8-1.7 4.8-7.4 7-12 5.2-6.2-2.4-9-9.6-6.5-15.6C17.4 10.6 26 7.8 33 10.8"/></svg>';
        this.veil = el("div", "sp-veil", { hidden: true, role: "status", "aria-live": "polite" }, [
            el("div", "sp-veil-card", {}, [emblem, this.veilTitle, this.veilSub]),
        ]);

        this.root = el("div", "sp-hud", {}, [
            this.topBar,
            this.alertBar,
            this.perksDrawer,
            this.waitingCard,
            this.spectateBar,
            this.dockWrap,
            this.pickWrap,
            this.overWrap,
        ]);

        window.addEventListener("keydown", (e) => this.onKeyDown(e));
        this.applyLocale();
    }

    public get isTransitioning(): boolean {
        return this.pending !== null || this.reconnectingIslandUntil > 0;
    }

    public get isModalBlocking(): boolean {
        return (
            this.isTransitioning ||
            !this.dockWrap.hidden ||
            !this.pickWrap.hidden ||
            !this.overWrap.hidden
        );
    }

    public get hasOpenOverlay(): boolean {
        return this.isModalBlocking || this.perksDrawerOpen;
    }

    /** Called by `ZoneMapOverlay` when clicking the Fields Dock or Spiral Island on the world map. */
    public openFromMap(): void {
        const zone = resolveZoneId(this.net.state.serverGamemode);
        if (zone !== "fields") {
            const msg = st(isSpiralUnlocked(this.net.state.story?.steps) ? "spiral.mapNeedFields" : "spiral.mapNeedFieldsLocked");
            this.net.state.pushNotification(msg, 0x3ea8db, 3800, "spiral-map", performance.now());
            return;
        }
        this.host.closeGamePanels();
        this.dockOpen = true;
        this.awaitingInspect = true;
        this.lastDockSig = "";
        this.send({ action: "inspect" });
        this.renderDockModal(this.net.state, performance.now());
    }

    public closeDock(): void {
        if (this.net.state.spiral?.phase === "ready") return;
        this.dockOpen = false;
        this.awaitingInspect = false;
        setShown(this.dockWrap, false);
    }

    /** Called when the top-left `×` leave button is confirmed while inside Spiral. */
    public requestLeaveFromVitals(): void {
        const phase = this.net.state.spiral?.phase;
        this.send({ action: phase === "over" ? "return" : "leave" });
    }

    /**
     * Claim `ClientBound.Accept` while a Spiral `redirect`, `return`, or unexpected mid-run
     * reconnect on `expedition/fields` is in progress so `HomePage.onAccept()` cannot hijack it.
     */
    public onAccept(): boolean {
        this.clearPendingSubmission();
        const p = this.pending;
        if (p) {
            // On `redirect`, SpiralArena spawns authoritatively from the locked snapshot;
            // never send a client `Spawn` packet (which could overwrite name or send a fallback template).
            if (p.kind === "return" && !p.spawned && !this.net.state.isAlive()) {
                const ownedLoadout = this.resolveOwnedLoadoutId(p.loadout);
                if (ownedLoadout) {
                    p.spawned = true;
                    this.net.sendSpawn(p.playerName, ownedLoadout);
                } else {
                    // No owned loadout available: release cleanly to lobby instead of fabricating a Tick template.
                    this.finishTransition(true);
                }
            }
            return true;
        }
        if (this.reconnectingIslandUntil > 0) {
            return true;
        }
        return false;
    }

    private resolveOwnedLoadoutId(preferred = ""): string {
        return (
            preferred ||
            this.net.state.zone?.loadout ||
            this.host.activeLoadoutId() ||
            account?.activeLoadout ||
            account?.loadouts?.find((l) => l.errors.length === 0)?.id ||
            account?.loadouts?.[0]?.id ||
            ""
        );
    }

    public applyLocale(): void {
        setText(this.dockRefreshBtn, st("spiral.refresh"));
        setText(this.dockDismissBtn, st("spiral.close"));
        setText(this.dockStartLabel, st("spiral.startLabel"));
        setText(this.dockWaveInputLabel, st("spiral.waveInputLabel"));
        this.dockWaveInput.placeholder = st("spiral.waveInputPlaceholder");
        this.dockWaveInput.setAttribute("aria-label", st("spiral.waveInputLabel"));
        this.dockWavePrevBtn.setAttribute("aria-label", st("spiral.wavePrev"));
        this.dockWaveNextBtn.setAttribute("aria-label", st("spiral.waveNext"));
        this.dockWaveSlider.setAttribute("aria-label", st("spiral.waveSliderLabel"));
        setText(this.dockWavePresetsLbl, st("spiral.wavePresetsLabel"));
        setText(this.dockGunsTitle, st("spiral.exclusiveTitle"));
        setText(this.dockRules, st("spiral.rulesNote"));
        setText(this.dockCancelBtn, st("spiral.cancelBtn"));
        setText(this.minimapName, st("spiral.name"));
        setText(this.perksDrawerTitle, st("spiral.perksTitle"));
        setText(this.waitingTitle, st("spiral.waitingTitle"));
        setText(this.spectateBadge, st("spiral.spectatingBadge"));
        setText(this.spectateRespawn, st("spiral.respawnNextWave"));
        this.waveHud.applyLocale();
        this.lastBarMeasureKey = "";
        this.measureTopBar();
        setText(this.pickTitle, st("spiral.pickTitle"));
        setText(this.pickWaitMsg, st("spiral.pickWaiting"));
        setText(this.overTitle, st("spiral.overTitle"));
        setText(this.overNewBest, st("spiral.overNewBest"));
        setText(this.overWaveLbl, st("spiral.overWave"));
        setText(this.overBestLbl, st("spiral.overBest"));
        setText(this.overPerksLbl, st("spiral.overPerks"));
        setText(this.overLootTitle, st("spiral.overLootTitle"));
        setText(this.overXpLbl, st("spiral.overXpLabel"));
        setText(this.overLootEmpty, st("spiral.overLootEmpty"));
        setText(this.overLootSaved, st("spiral.overLootSaved"));
        this.dockPanel.setAttribute("aria-label", st("spiral.dockTitle"));
        this.pickPanel.setAttribute("aria-label", st("spiral.pickTitle"));
        this.overPanel.setAttribute("aria-label", st("spiral.overTitle"));
        this.dockGunsList.replaceChildren(...SPIRAL_GUNS.map((gun) => makeExclusiveChip(gun)));
        this.lastDockSig = this.lastDockOptsSig = this.lastPickSig = this.lastOverSig = this.lastWaitSig = this.lastTopSig = "";
        this.syncLeaveButtons(performance.now());
        if (this.pending) this.syncVeilText(this.pending.kind);
        else if (this.reconnectingIslandUntil > 0) this.syncVeilText("reconnect");
    }

    private send(action: SpiralAction): boolean {
        return this.net.sendSpiral(action);
    }

    private safeStartOptions(maxStart: number): number[] {
        try {
            const opts = startOptions(maxStart);
            return opts.length > 0 ? [...opts] : [1];
        } catch {
            return [1];
        }
    }

    private beginTransition(kind: "redirect" | "return", now: number, returnReason?: SpiralState["reason"]): void {
        const playerName = this.host.playerName();
        const loadout = this.resolveOwnedLoadoutId();
        this.host.closeGamePanels();
        this.host.onModalOpen?.();
        this.dockOpen = false;
        this.awaitingInspect = false;
        this.perksDrawerOpen = false;
        this.leaveConfirmUntil = 0;
        this.submittedTurn = undefined;
        this.reconnectingIslandUntil = 0;
        if (kind === "return") {
            this.inIslandRun = false;
            this.runLoot = [];
        }
        setShown(this.topBar, false);
        this.waveHud.reset();
        setShown(this.alertBar, false);
        setShown(this.minimapSub, false);
        setShown(this.dockWrap, false);
        setShown(this.pickWrap, false);
        setShown(this.overWrap, false);
        setShown(this.waitingCard, false);
        setShown(this.spectateBar, false);
        setShown(this.perksDrawer, false);

        this.pending = {
            kind,
            startedAt: now,
            playerName,
            loadout,
            returnReason,
            spawned: false,
        };
        this.syncVeilText(kind);
        setShown(this.veil, true);
        toggleClass(this.veil, "is-on", true);

        // One-shot reconnect to the normal Fields endpoint; server routes by confirmed Spiral roster.
        this.net.connect("expedition/fields");
    }

    private finishTransition(refresh = false): void {
        this.pending = null;
        this.reconnectingIslandUntil = 0;
        toggleClass(this.veil, "is-on", false);
        setShown(this.veil, false);
        if (refresh) refreshAccount().catch(() => {});
    }

    private syncVeilText(kind: "redirect" | "return" | "reconnect"): void {
        setText(
            this.veilTitle,
            st(kind === "redirect" ? "spiral.sailingTo" : kind === "return" ? "spiral.sailingBack" : "spiral.reconnecting")
        );
        setText(this.veilSub, st("spiral.sailingHint"));
    }

    private pushReturnNotice(reason: SpiralState["reason"] | undefined, now: number): void {
        if (reason === "cancelled") {
            this.net.state.pushNotification(st("spiral.returnCancelledNotice"), 0xd99a32, 4200, "spiral-return", now);
        } else if (reason === "failed") {
            this.net.state.pushNotification(st("spiral.returnFailedNotice"), 0xd95257, 5000, "spiral-return", now);
        }
    }

    private handleLeaveClick(): void {
        const now = performance.now();
        if (this.leaveConfirmUntil > now) {
            this.leaveConfirmUntil = 0;
            this.syncLeaveButtons(now);
            this.send({ action: "leave" });
            return;
        }
        this.leaveConfirmUntil = now + LEAVE_CONFIRM_MS;
        this.syncLeaveButtons(now);
    }

    private syncLeaveButtons(now: number): void {
        const asking = this.leaveConfirmUntil > now;
        const label = st(asking ? "spiral.leaveConfirm" : "spiral.leaveBtn");
        for (const btn of [this.waitingLeaveBtn, this.spectateLeaveBtn]) {
            setText(btn, label);
            toggleClass(btn, "is-asking", asking);
        }
    }

    private onKeyDown(e: KeyboardEvent): void {
        if (e.defaultPrevented || e.repeat || e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey) return;
        if (this.host.isInputBlocked()) return;

        if (e.key === "Escape" || e.code === "Escape") {
            if (this.perksDrawerOpen) {
                e.preventDefault();
                e.stopImmediatePropagation();
                this.perksDrawerOpen = false;
                this.syncPerksDrawer();
                return;
            }
            if (this.dockOpen && this.net.state.spiral?.phase !== "ready") {
                e.preventDefault();
                e.stopImmediatePropagation();
                this.closeDock();
                return;
            }
            return;
        }

        const spiral = this.net.state.spiral;
        if (!spiral) return;

        // 1 / 2 / 3 shortcuts for perk pick
        if (spiral.phase === "pick" && !this.pickWrap.hidden && spiral.choices && spiral.choices.length > 0 && spiral.turn !== undefined) {
            const idx = e.code === "Digit1" || e.code === "Numpad1" ? 0
                : e.code === "Digit2" || e.code === "Numpad2" ? 1
                : e.code === "Digit3" || e.code === "Numpad3" ? 2
                : -1;
            if (idx >= 0 && idx < spiral.choices.length) {
                e.preventDefault();
                e.stopImmediatePropagation();
                this.submitPick(idx, spiral.turn);
                return;
            }
        }

        if (e.code === "Enter" || e.code === "NumpadEnter") {
            if (spiral.phase === "over" && !this.overWrap.hidden) {
                e.preventDefault();
                e.stopImmediatePropagation();
                if (!this.returnSent && this.send({ action: "return" })) {
                    this.returnSent = true;
                    this.overReturnBtn.disabled = true;
                }
                return;
            }
            if (spiral.phase === "ready" && !this.dockWrap.hidden) {
                const me = spiral.members.find((m) => m.self);
                if (me && !me.ready) {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    this.send({ action: "ready" });
                }
            }
        }
    }

    private clearPendingSubmission(): void {
        if (this.submittedTurn !== undefined) {
            this.submittedTurn = undefined;
            this.lastPickSig = "";
        }
        if (this.returnSent || this.overReturnBtn.disabled) {
            this.returnSent = false;
            this.overReturnBtn.disabled = false;
            this.lastOverSig = "";
        }
    }

    private submitPick(index: number, turn: number): void {
        if (this.submittedTurn === turn) return;
        if (!this.send({ action: "pick", index, turn })) return;
        this.submittedTurn = turn;
        const cards = this.pickGrid.querySelectorAll<HTMLButtonElement>(".sp-perk-card");
        cards.forEach((btn, i) => {
            btn.disabled = true;
            toggleClass(btn, "is-picked", i === index);
        });
    }

    private syncPerksDrawer(): void {
        const spiral = this.net.state.spiral;
        const show = this.perksDrawerOpen && Boolean(spiral && isSpiralIslandPhase(spiral.phase));
        setShown(this.perksDrawer, show);
        this.perksBtn.setAttribute("aria-expanded", String(show));
        if (!show || !spiral) return;
        const grouped = groupPicks(spiral.picks);
        if (grouped.length === 0) {
            this.perksDrawerList.replaceChildren(el("div", "sp-perks-empty ol-thin", {}, [st("spiral.perksEmpty")]));
            return;
        }
        this.perksDrawerList.replaceChildren(
            ...grouped.map(({ id, count }) => {
                const { face, dark } = perkColor(id);
                const iconEl = el("span", "sp-perk-mini-ico");
                iconEl.innerHTML = perkIconSvg(id);
                iconEl.style.setProperty("--pc", face);
                iconEl.style.setProperty("--pd", dark);
                const nameRow = el("div", "sp-perk-mini-name ol-thin", {}, [
                    formatPerkName(id),
                    ...(count > 1 ? [el("span", "sp-perk-stack ol-thin", {}, [`×${count}`])] : []),
                ]);
                return el("div", "sp-perk-mini", {}, [
                    iconEl,
                    el("div", "sp-perk-mini-text", {}, [
                        nameRow,
                        el("div", "sp-perk-mini-desc ol-thin", {}, renderKeywordNodes(formatPerkDescription(id), { interactive: true })),
                    ]),
                ]);
            })
        );
    }

    private handleNewPacket(state: WorldState, now: number): void {
        const spiral = state.spiral;
        if (!spiral) {
            this.clearPendingSubmission();
            return;
        }
        this.awaitingInspect = false;

        if (spiral.phase === "redirect" || spiral.phase === "return") {
            const key = `${spiral.phase}:${state.spiralRevision}`;
            if (this.lastTriggerKey !== key) {
                this.lastTriggerKey = key;
                this.beginTransition(spiral.phase, now, spiral.phase === "return" ? spiral.reason : undefined);
            }
            return;
        }

        if (spiral.phase === "ready") {
            this.host.closeGamePanels();
            this.dockOpen = true;
            this.lastDockSig = "";
        } else if (spiral.phase === "dock") {
            if (spiral.reason === "cancelled" || spiral.reason === "failed") {
                this.host.closeGamePanels();
                this.dockOpen = true;
            }
            this.lastDockSig = "";
        }

        if (isSpiralIslandPhase(spiral.phase)) {
            if (!this.inIslandRun) {
                this.inIslandRun = true;
                this.runLoot = [];
                this.entryBest = spiral.best;
                this.perksDrawerOpen = false;
            }
            this.dockOpen = false;
            if (spiral.phase !== "pick" || spiral.turn !== this.submittedTurn) {
                this.submittedTurn = undefined;
            }
            if (spiral.phase !== "over") {
                this.returnSent = false;
                this.overReturnBtn.disabled = false;
            }
        } else {
            this.inIslandRun = false;
            this.submittedTurn = undefined;
            this.returnSent = false;
            this.overReturnBtn.disabled = false;
        }

        if (spiral.phase === "over") {
            if (spiral.loot !== undefined) {
                this.runLoot = mergeRunLoot([], spiral.loot);
                this.lastOverSig = "";
            }
            if (now - this.lastAccountRefresh >= ACCOUNT_REFRESH_GAP_MS) {
                this.lastAccountRefresh = now;
                refreshAccount().catch(() => {});
            }
        }
    }

    /** Process a newly decoded `ClientBound.Spiral` packet immediately before any server-side socket close. */
    public onPacket(now = performance.now()): void {
        const state = this.net.state;
        if (state.spiralRevision === this.lastRevision) return;
        this.lastRevision = state.spiralRevision;
        this.handleNewPacket(state, now);
    }

    public update(
        state: WorldState,
        alive: boolean,
        now: number,
        view?: {
            readonly viewW: number;
            readonly viewH: number;
            readonly dpr: number;
            readonly compact: boolean;
            readonly reducedMotion: boolean;
        }
    ): void {
        if (this.net.status !== "connected" || !state.accepted) {
            this.clearPendingSubmission();
        }
        // 1. Handle newly arrived Spiral packets once per revision (also handles direct state injection)
        if (state.spiralRevision !== this.lastRevision) {
            this.lastRevision = state.spiralRevision;
            this.handleNewPacket(state, now);
        }

        // 2. Track active redirect / return reconnect lifecycle
        if (this.pending) {
            const p = this.pending;
            const { kind, startedAt } = p;
            const spiralRoom = isSpiralRoom(state);
            const ownedLoadout = kind === "redirect" && !p.spawned ? this.resolveOwnedLoadoutId(p.loadout) : "";
            const outcome = resolveTransitionOutcome({
                kind,
                spiralRoom,
                alive,
                inFields: resolveZoneId(state.serverGamemode) === "fields",
                hasArena: Boolean(state.arena),
                accepted: state.accepted,
                spiralPhase: state.spiral?.phase,
                spawned: p.spawned,
                hasOwnedLoadout: Boolean(ownedLoadout),
                timedOut: now - startedAt >= TRANSITION_TIMEOUT_MS,
                failed: Boolean(state.lastLoadoutError) || (this.net.status === "disconnected" && now - startedAt > 1800 && !this.net.isOpen()),
            });
            if (outcome === "arrived_redirect") {
                this.finishTransition(false);
            } else if (outcome === "arrived_return") {
                const reason = p.returnReason;
                this.inIslandRun = false;
                this.runLoot = [];
                this.finishTransition(true);
                this.pushReturnNotice(reason, now);
            } else if (outcome === "respawn_fields") {
                p.spawned = true;
                this.net.sendSpawn(p.playerName, ownedLoadout);
            } else if (outcome === "cancelled_redirect") {
                this.inIslandRun = false;
                this.runLoot = [];
                this.finishTransition(true);
                this.pushReturnNotice("cancelled", now);
            } else if (outcome === "failed") {
                this.finishTransition(false);
            }
        }

        const spiral = state.spiral;
        const spiralRoom = isSpiralRoom(state);
        const phase = spiral?.phase;

        // 2b. Preserve Spiral transition veil on unexpected mid-run same-URL reconnect so HomePage never hijacks it
        if (!this.pending && this.inIslandRun) {
            const onFieldsEndpoint = this.net.currentGamemode === "expedition/fields";
            if (spiralRoom) {
                if (this.reconnectingIslandUntil > 0) {
                    this.reconnectingIslandUntil = 0;
                    toggleClass(this.veil, "is-on", false);
                    setShown(this.veil, false);
                }
            } else if (onFieldsEndpoint && (this.net.status === "connecting" || this.net.status === "disconnected" || (this.net.status === "connected" && !state.arena))) {
                if (this.reconnectingIslandUntil === 0) {
                    this.reconnectingIslandUntil = now + TRANSITION_TIMEOUT_MS;
                    this.syncVeilText("reconnect");
                    setShown(this.veil, true);
                    toggleClass(this.veil, "is-on", true);
                }
                if (now >= this.reconnectingIslandUntil || (this.net.status === "disconnected" && this.net.isReconnectStopped)) {
                    this.inIslandRun = false;
                    this.runLoot = [];
                    this.finishTransition(false);
                }
            } else if (this.reconnectingIslandUntil > 0 && state.accepted && state.arena && resolveZoneId(state.serverGamemode) === "fields") {
                // Reconnected after the Spiral room ended: cleanly return to Fields without flashing HomePage.
                this.inIslandRun = false;
                this.runLoot = [];
                const ownedLoadout = this.resolveOwnedLoadoutId();
                if (!alive && ownedLoadout) {
                    this.pending = {
                        kind: "return",
                        startedAt: now,
                        playerName: this.host.playerName(),
                        loadout: ownedLoadout,
                        spawned: true,
                    };
                    this.reconnectingIslandUntil = 0;
                    this.syncVeilText("return");
                    this.net.sendSpawn(this.pending.playerName, ownedLoadout);
                } else {
                    this.finishTransition(true);
                }
            } else if (!onFieldsEndpoint) {
                this.inIslandRun = false;
                this.runLoot = [];
                this.perksDrawerOpen = false;
                this.submittedTurn = undefined;
                if (this.reconnectingIslandUntil > 0) this.finishTransition(false);
                setShown(this.perksDrawer, false);
            }
        }

        const hud = this.root.parentElement;
        if (hud) toggleClass(hud, "is-spiral", spiralRoom);

        // Reset 2-click leave timer after expiry
        if (this.leaveConfirmUntil > 0 && now >= this.leaveConfirmUntil) {
            this.leaveConfirmUntil = 0;
            this.syncLeaveButtons(now);
        }

        // Reset run tracking if disconnected back to home/other zone (outside an active reconnect window)
        if (!spiralRoom && !this.isTransitioning && this.inIslandRun) {
            this.inIslandRun = false;
            this.runLoot = [];
            this.perksDrawerOpen = false;
            this.submittedTurn = undefined;
            setShown(this.alertBar, false);
            setShown(this.perksDrawer, false);
        }

        // 3. Dock & Ready modal (outside island, in Fields)
        const showDock = !this.isTransitioning && !spiralRoom && (this.dockOpen || phase === "ready");
        setShown(this.dockWrap, showDock);
        if (showDock) this.renderDockModal(state, now);

        // 4. In-island chrome & phase overlays (wave capsule + mob cards appear ONLY in `phase === "wave"`)
        const showTopBar = spiralRoom && !this.isTransitioning && phase === "wave";
        setShown(this.topBar, showTopBar);
        setShown(this.minimapSub, spiralRoom && !this.isTransitioning);
        if (spiralRoom && !this.isTransitioning) {
            const w = spiral?.wave ?? 1;
            setText(this.minimapName, st("spiral.name"));
            setText(
                this.minimapMeta,
                spiral && spiral.best > 0
                    ? st("spiral.minimapMeta", { wave: w, best: spiral.best })
                    : st("spiral.waveBadge", { wave: w })
            );
        }
        if (showTopBar && spiral) {
            const viewInfo = view ?? {
                viewW: typeof window !== "undefined" ? window.innerWidth : 1280,
                viewH: typeof window !== "undefined" ? window.innerHeight : 720,
                dpr: typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1,
                compact: false,
                reducedMotion: false,
            };
            this.renderTopBar(spiral, state.spiralReceived, now, viewInfo);
            this.syncPerksDrawer();
        } else {
            this.waveHud.reset();
            this.perksDrawerOpen = false;
            setShown(this.perksDrawer, false);
        }

        const showSettleRetry = showTopBar && phase === "wave" && spiral?.reason === "failed";
        setShown(this.alertBar, showSettleRetry);
        if (showSettleRetry && spiral) {
            setText(this.alertBar, st("spiral.settleRetrying", { wave: spiral.wave }));
        }

        const barMeasureKey = showTopBar
            ? `${spiral?.wave ?? 0}:${spiral?.field?.length ?? 0}:${view?.viewW ?? 0}x${view?.viewH ?? 0}:${this.perksDrawerOpen ? 1 : 0}`
            : "";
        if (barMeasureKey !== this.lastBarMeasureKey) {
            this.lastBarMeasureKey = barMeasureKey;
            this.measureTopBar();
        }

        const showWaiting = spiralRoom && !this.isTransitioning && phase === "waiting";
        setShown(this.waitingCard, showWaiting);
        if (showWaiting && spiral) this.renderWaitingCard(spiral, state.spiralReceived, now);

        const showPick = spiralRoom && !this.isTransitioning && phase === "pick";
        setShown(this.pickWrap, showPick);
        if (showPick && spiral) this.renderPickModal(spiral, state.spiralReceived, now);

        const showOver = spiralRoom && !this.isTransitioning && phase === "over";
        setShown(this.overWrap, showOver);
        if (showOver && spiral) this.renderOverModal(spiral, state.spiralReceived, now);

        const fallen = !alive;
        const showSpectate = spiralRoom && !this.isTransitioning && (phase === "wave" || phase === "pick") && fallen && !showPick;
        setShown(this.spectateBar, showSpectate);
        if (hud) toggleClass(hud, "is-spiral-spec", showSpectate);
        if (showSpectate && spiral) {
            const total = Math.max(1, spiral.members.length);
            const aliveCount = spiral.members.filter((m) => m.alive).length;
            setText(this.spectateAlive, st("spiral.spectatingAlive", { alive: aliveCount, total }));
            const killerName = spiral.killedBy ? formatKillerName(spiral.killedBy) : "";
            setShown(this.spectateKiller, Boolean(killerName));
            if (killerName) setText(this.spectateKiller, st("spiral.killedBy", { killer: killerName }));
        }
        const specMeasureKey = showSpectate ? `${view?.viewW ?? 0}x${view?.viewH ?? 0}|${spiral?.killedBy ? 1 : 0}` : "";
        if (specMeasureKey !== this.lastSpecMeasureKey) {
            this.lastSpecMeasureKey = specMeasureKey;
            const specH = showSpectate ? this.spectateBar.offsetHeight : 0;
            if (hud && specH !== this.lastSpecHeight) {
                this.lastSpecHeight = specH;
                setStyle(hud, "--spiral-spec-h", `${specH}px`);
            }
        }

        const blocking = this.isModalBlocking;
        if (blocking && !this.wasModalBlocking) {
            this.host.onModalOpen?.();
        }
        this.wasModalBlocking = blocking;
    }

    public measureTopBar(): void {
        const hud = this.root.parentElement;
        if (!hud) return;
        const barH = this.topBar.hidden ? 0 : this.topBar.offsetHeight;
        if (barH !== this.lastBarHeight) {
            this.lastBarHeight = barH;
            setStyle(hud, "--spiral-bar-h", `${barH}px`);
        }
    }

    /** Renders the dock / ready dialog (supports both live updates and static preview rendering). */
    public renderDockModal(state: WorldState, now: number): void {
        const spiral = state.spiral;
        const isReady = spiral?.phase === "ready";
        const unlocked = spiral ? spiral.unlocked : isSpiralUnlocked(state.story?.steps);
        const best = spiral?.best ?? 0;
        const maxStart = Math.max(1, Math.floor(spiral?.maxStart ?? 1));
        const leader = spiral ? spiral.leader : true;
        const canEdit = leader && unlocked && !isReady;
        const options = this.safeStartOptions(maxStart);
        this.selectedWave = clampSelectedWave(this.selectedWave, options, spiral?.wave);

        setText(this.dockTitle, st(isReady ? "spiral.readyTitle" : "spiral.dockTitle"));
        setText(this.dockBest, best > 0 ? st("spiral.best", { wave: best }) : st("spiral.bestNone"));
        setShown(this.dockRefreshBtn, !isReady);
        setShown(this.dockCloseBtn, !isReady);
        setShown(this.readyBanner, isReady);
        setShown(this.dockWaveCard, !isReady);
        setShown(this.dockGunsWrap, !isReady);

        this.dockWaveInput.max = String(maxStart);
        this.dockWaveInput.disabled = !canEdit;
        if (document.activeElement !== this.dockWaveInput) {
            this.dockWaveInput.value = String(this.selectedWave);
        }
        this.dockWavePrevBtn.disabled = !canEdit || this.selectedWave <= 1;
        this.dockWaveNextBtn.disabled = !canEdit || this.selectedWave >= maxStart;
        this.dockWaveSlider.max = String(maxStart);
        this.dockWaveSlider.value = String(this.selectedWave);
        this.dockWaveSlider.disabled = !canEdit || maxStart <= 1;
        toggleClass(this.dockWaveScrubberRow, "is-locked", !canEdit || maxStart <= 1);
        const pct = maxStart > 1 ? Math.max(0, Math.min(100, ((this.selectedWave - 1) / (maxStart - 1)) * 100)) : 0;
        setStyle(this.dockWaveScrubberFill, "width", `${pct}%`);
        setStyle(this.dockWaveScrubberThumb, "left", `${pct}%`);

        // Reason / lock notice
        let notice = unlocked && spiral?.reason === "locked"
            ? st("spiral.reason.teammateLocked")
            : spiralReasonText(spiral?.reason);
        if (!notice && !unlocked) {
            notice = st("spiral.chapterProgress", { done: spiralChapterProgress(state.story?.steps) });
        } else if (!notice && this.awaitingInspect && !spiral) {
            notice = st("spiral.loading");
        }
        setShown(this.dockReason, Boolean(notice));
        if (notice) {
            setText(this.dockReason, notice);
            toggleClass(this.dockReason, "is-warn", !unlocked || Boolean(spiral?.reason && spiral.reason !== "cancelled"));
        }

        // Countdown bar in ready phase (always scaled against actual 20s timeout)
        if (isReady && spiral) {
            const remMs = remainCountdownMs(spiral.ms, state.spiralReceived, now);
            const secs = Math.ceil(remMs / 1000);
            setText(this.readyWaveText, st("spiral.startWave", { wave: spiral.wave }));
            setText(this.readyTimerText, st("spiral.countdown", { secs }));
            this.readyBarFill.set(
                countdownProgress(remMs, spiral.ms, SPIRAL_READY_TIMEOUT_MS),
                secs <= 5 ? "#f14e54" : "#3ea8db"
            );
        }

        const activeWave = isReady && spiral ? spiral.wave : this.selectedWave;
        const members = spiral?.members ?? [];
        const sig = `${isReady ? 1 : 0}|${unlocked ? 1 : 0}|${leader ? 1 : 0}|${maxStart}|${activeWave}|${options.join(",")}|${members.map((m) => `${m.name}:${+m.ready}:${+m.alive}:${+m.self}`).join("|")}`;
        if (sig !== this.lastDockSig) {
            this.lastDockSig = sig;
            setText(this.dockWaveCap, st("spiral.waveCapShort", { max: maxStart }));
            setText(this.dockWaveMaxBound, String(maxStart));
            setText(
                this.dockStartNote,
                leader ? st("spiral.startMaxNote", { wave: maxStart }) : st("spiral.startLeaderOnly")
            );
            const isCustomWave = !options.includes(this.selectedWave);
            toggleClass(this.dockWaveCustomTag, "is-off", !isCustomWave);
            setText(this.dockWaveCustomTag, st("spiral.waveCustomTag", { wave: this.selectedWave }));

            // Live fixed-height wave telemetry strip (never collapses height)
            const perks = pickCount(activeWave - 1);
            setText(
                this.dockBriefPerks,
                perks > 0 ? st("spiral.briefPerksCount", { count: perks }) : st("spiral.briefPerksNone")
            );
            toggleClass(this.dockBriefPerks, "is-perk", perks > 0);

            const allSuper = activeWave >= 70;
            const superBoss = !allSuper && activeWave >= 60;
            const superMob = !allSuper && !superBoss && activeWave >= 46;
            const bossStart = !allSuper && !superBoss && !superMob && isSpiralBossWave(activeWave);
            setText(
                this.dockBriefTier,
                st(
                    allSuper
                        ? "spiral.briefTierAllSuper"
                        : superBoss
                            ? "spiral.briefTierSuperBoss"
                            : superMob
                                ? "spiral.briefTierSuperMob"
                                : bossStart
                                    ? "spiral.briefTierBoss"
                                    : "spiral.briefTierNormal"
                )
            );
            toggleClass(this.dockBriefTier, "is-danger", allSuper || superBoss);
            toggleClass(this.dockBriefTier, "is-warn", superMob);
            toggleClass(this.dockBriefTier, "is-boss", bossStart);

            setText(this.dockBriefLoot, st(activeWave > 1 ? "spiral.briefLootSkip" : "spiral.briefLootFull"));
            toggleClass(this.dockBriefLoot, "is-skip", activeWave > 1);

            // Boss-wave exclusive drop pool readiness at first encountered Boss wave
            const firstBossWave = Math.max(5, Math.ceil(activeWave / 5) * 5);
            let unlockedGuns = 0;
            for (const child of Array.from(this.dockGunsList.children) as HTMLElement[]) {
                const gunWave = Number.parseInt(child.getAttribute("data-gun-wave") ?? "0", 10);
                const ready = gunWave > 0 && gunWave <= firstBossWave;
                if (ready) unlockedGuns++;
                toggleClass(child, "is-active", ready);
                toggleClass(child, "is-upcoming", !ready);
            }
            setText(this.dockGunsMeta, st("spiral.exclusivePoolCount", { count: unlockedGuns, total: SPIRAL_GUNS.length }));

            const optsSig = `${+canEdit}|${options.join(",")}`;
            if (optsSig !== this.lastDockOptsSig) {
                this.lastDockOptsSig = optsSig;
                this.dockWaveRow.replaceChildren(
                    ...options.map((wave) => {
                        const waveLabel = st("spiral.startWave", { wave });
                        const btn = el("button", "sp-wave-btn ol-thin", {
                            type: "button",
                            role: "radio",
                            "aria-checked": "false",
                            "aria-label": waveLabel,
                            title: waveLabel,
                            "data-wave": String(wave),
                            disabled: !canEdit,
                        }, [String(wave)]);
                        noFocus(btn);
                        btn.addEventListener("click", () => {
                            this.selectedWave = wave;
                            this.dockWaveInput.value = String(wave);
                            this.lastDockSig = "";
                            this.renderDockModal(this.net.state, performance.now());
                        });
                        return btn;
                    })
                );
            }
            for (const child of Array.from(this.dockWaveRow.children) as HTMLButtonElement[]) {
                const bw = Number.parseInt(child.getAttribute("data-wave") ?? "0", 10);
                const selected = bw === this.selectedWave;
                toggleClass(child, "is-selected", selected);
                child.setAttribute("aria-checked", String(selected));
            }

            setText(this.dockCrewTitle, st("spiral.crewTitle", { count: Math.max(1, members.length) }));
            toggleClass(this.dockCrewList, "is-multi", members.length > 1);
            this.dockCrewList.replaceChildren(
                ...members.map((m) =>
                    this.makeMemberRow(
                        m.name,
                        m.self,
                        isReady
                            ? (m.ready ? st("spiral.readyYes") : st("spiral.readyWait"))
                            : (!m.alive ? st("spiral.awayFields") : ""),
                        isReady
                            ? (m.ready ? "ok" : "wait")
                            : (!m.alive ? "dead" : "neutral")
                    )
                )
            );
            setShown(this.dockCrewWrap, members.length > 0);
        }

        // Footer buttons
        const me = members.find((m) => m.self);
        setShown(this.dockSailBtn, !isReady);
        setShown(this.dockDismissBtn, !isReady);
        setShown(this.dockConfirmBtn, isReady);
        setShown(this.dockCancelBtn, isReady);

        if (!isReady) {
            setText(this.dockSailBtn, st("spiral.sailBtn", { wave: this.selectedWave }));
            this.dockSailBtn.disabled = !unlocked || !leader || (this.awaitingInspect && !spiral);
        } else {
            const confirmed = Boolean(me?.ready);
            setText(this.dockConfirmBtn, st(confirmed ? "spiral.confirmedBtn" : "spiral.confirmBtn"));
            this.dockConfirmBtn.disabled = confirmed;
        }
    }

    private renderTopBar(
        spiral: SpiralState,
        receivedAtMs: number,
        now: number,
        view: {
            readonly viewW: number;
            readonly viewH: number;
            readonly dpr: number;
            readonly compact: boolean;
            readonly reducedMotion: boolean;
        }
    ): void {
        this.waveHud.update(spiral, receivedAtMs, now, view);
        const perkCount = spiral.picks?.length ?? 0;
        setText(this.perksBtn, st("spiral.perksBtn", { count: perkCount }));

        const sig = `${spiral.phase}|${spiral.members.map((m) => `${m.name}:${+m.alive}:${+m.ready}:${+m.self}`).join(",")}`;
        if (sig !== this.lastTopSig) {
            this.lastTopSig = sig;
            setShown(this.crewDots, spiral.members.length > 1);
            if (spiral.members.length > 1) {
                this.crewDots.replaceChildren(
                    ...spiral.members.map((m) => {
                        const cls = m.alive ? "is-ok" : "is-dead";
                        const label = m.name || t("hud.unnamed");
                        return el("span", `sp-crew-dot ${cls}${m.self ? " is-self" : ""}`, {
                            title: `${label} (${st(m.alive ? "spiral.aliveYes" : "spiral.aliveNo")})`,
                        });
                    })
                );
            }
        }
    }

    private renderWaitingCard(spiral: SpiralState, receivedAtMs: number, now: number): void {
        const remMs = remainCountdownMs(spiral.ms, receivedAtMs, now);
        const sub = remMs > 0
            ? `${st("spiral.startWave", { wave: spiral.wave })} · ${st("spiral.countdown", { secs: Math.ceil(remMs / 1000) })}`
            : st("spiral.startWave", { wave: spiral.wave });
        setText(this.waitingSub, sub);

        const sig = spiral.members.map((m) => `${m.name}:${+m.ready}:${+m.self}`).join("|");
        if (sig !== this.lastWaitSig) {
            this.lastWaitSig = sig;
            this.waitingList.replaceChildren(
                ...spiral.members.map((m) =>
                    this.makeMemberRow(
                        m.name,
                        m.self,
                        st(m.ready ? "spiral.arrivedYes" : "spiral.arrivedWait"),
                        m.ready ? "ok" : "wait"
                    )
                )
            );
        }
    }

    /** Renders the 3-choice perk selection / jump-wave catch-up modal. */
    public renderPickModal(spiral: SpiralState, receivedAtMs: number, now: number): void {
        const turn = spiral.turn ?? 0;
        const choices = spiral.choices ?? [];
        const owned = groupPicks(spiral.picks);
        const ownedCounts = new Map(owned.map((g) => [g.id, g.count]));
        const display = resolvePickDisplay(spiral);
        const waitingMates = display.waitingMates;

        setText(
            this.pickSub,
            display.catchup
                ? st("spiral.pickCatchup", { turn: display.turn, count: display.picksCount })
                : st("spiral.pickSub", { wave: spiral.wave, turn: display.turn })
        );

        const readyCount = spiral.members.filter((m) => m.ready).length;
        const total = Math.max(1, spiral.members.length);
        const showCrew = spiral.members.length > 1;
        setShown(this.pickCrewPill, showCrew);
        if (showCrew) {
            setText(this.pickCrewPill, st("spiral.pickCrewCount", { ready: readyCount, total }));
        }

        const remMs = remainCountdownMs(spiral.ms, receivedAtMs, now);
        const secs = Math.ceil(remMs / 1000);
        setShown(this.pickTimer, remMs > 0);
        setShown(this.pickBarTrack, remMs > 0);
        if (remMs > 0) {
            setText(this.pickTimer, st("spiral.countdown", { secs }));
            toggleClass(this.pickTimer, "is-urgent", secs <= 5);
            this.pickBarFill.set(
                countdownProgress(remMs, spiral.ms, SPIRAL_PICK_TIMEOUT_MS),
                secs <= 5 ? "#f14e54" : "#3ea8db"
            );
        }

        setShown(this.pickGrid, !waitingMates);
        setShown(this.pickHint, !waitingMates);
        setShown(this.pickWaitBox, waitingMates);
        setText(this.pickHint, st(isTouch() ? "spiral.pickHintTouch" : "spiral.pickHint"));

        const locked = this.submittedTurn === turn;
        const sig = `${turn}|${+locked}|${choices.join(",")}|${owned.map((g) => `${g.id}:${g.count}`).join(",")}|${waitingMates ? spiral.members.map((m) => `${m.name}:${+m.ready}`).join(",") : ""}`;
        if (sig !== this.lastPickSig) {
            this.lastPickSig = sig;

            if (!waitingMates) {
                this.pickGrid.replaceChildren(
                    ...choices.map((id, index) => {
                        const cat = perkCategory(id);
                        const { face, dark } = perkColor(id);
                        const prevCount = ownedCounts.get(id) ?? 0;
                        const ico = el("div", "sp-perk-ico");
                        ico.innerHTML = perkIconSvg(id);
                        const body = el("div", "sp-perk-body", {}, [
                            el("div", "sp-perk-name ol", {}, [formatPerkName(id)]),
                            ...(prevCount > 0 ? [el("span", "sp-perk-owned ol-thin", {}, [st("spiral.pickOwned", { count: prevCount })])] : []),
                            el("div", "sp-perk-desc ol-thin", {}, renderKeywordNodes(formatPerkDescription(id), { interactive: true })),
                        ]);
                        const card = el("button", "sp-perk-card", {
                            type: "button",
                            "data-perk-id": id,
                            "data-pick-index": String(index),
                            ...(cat ? { "data-perk-cat": cat } : {}),
                            disabled: locked,
                        }, [
                            el("span", "sp-perk-key ol-thin", { "aria-hidden": "true" }, [String(index + 1)]),
                            ...(cat ? [el("span", "sp-perk-cat ol-thin", {}, [st(`spiral.cat.${cat}`)])] : []),
                            ico,
                            body,
                        ]);
                        card.style.setProperty("--pc", face);
                        card.style.setProperty("--pd", dark);
                        noFocus(card);
                        card.addEventListener("click", () => this.submitPick(index, turn));
                        return card;
                    })
                );
            } else {
                setText(this.pickWaitMsg, st("spiral.pickWaitingFull", { ready: readyCount, total }));
                this.pickWaitList.replaceChildren(
                    ...spiral.members.map((m) =>
                        this.makeMemberRow(m.name, m.self, st(m.ready ? "spiral.readyYes" : "spiral.readyWait"), m.ready ? "ok" : "wait")
                    )
                );
            }

            setShown(this.pickOwnedBar, owned.length > 0);
            if (owned.length > 0) {
                this.pickOwnedBar.replaceChildren(
                    el("span", "sp-owned-label ol-thin", {}, [st("spiral.perksTitleColon")]),
                    ...owned.map(({ id, count }) => this.makeOwnedPerkChip(id, count))
                );
            }
        }
    }

    /** Renders the final settlement modal (`phase === "over"`). */
    public renderOverModal(spiral: SpiralState, receivedAtMs: number, now: number): void {
        const remMs = remainCountdownMs(spiral.ms, receivedAtMs, now);
        setText(
            this.overReturnBtn,
            remMs > 0 ? st("spiral.returnAuto", { secs: Math.ceil(remMs / 1000) }) : st("spiral.returnBtn")
        );

        const grouped = groupPicks(spiral.picks);
        const lootSig = this.runLoot.map((l) => `${l.kind}:${l.rarity}:${l.count}`).join(",");
        const xpVal = typeof spiral.xp === "number" && Number.isFinite(spiral.xp) ? Math.max(0, Math.floor(spiral.xp)) : null;
        const killerName = spiral.killedBy ? formatKillerName(spiral.killedBy) : "";
        const sig = `${spiral.wave}|${spiral.best}|${spiral.reason ?? ""}|${killerName}|${xpVal ?? ""}|${grouped.map((g) => `${g.id}:${g.count}`).join(",")}|${lootSig}|${spiral.members.map((m) => m.name).join(",")}`;
        if (sig === this.lastOverSig) return;
        this.lastOverSig = sig;

        const isNewBest = spiral.best > this.entryBest && spiral.best > 0;
        const failed = spiral.reason === "failed";
        setShown(this.overNewBest, isNewBest);
        const baseReason = failed ? st("spiral.overFailedReason", { wave: spiral.wave }) : spiralReasonText(spiral.reason ?? "wiped");
        setText(
            this.overReason,
            !failed && killerName ? `${baseReason} · ${st("spiral.killedBy", { killer: killerName })}` : baseReason
        );
        toggleClass(this.overReason, "is-warn", failed);
        setText(
            this.overLootSaved,
            failed ? st("spiral.overLootUnsaved", { wave: spiral.wave }) : st("spiral.overLootSaved")
        );
        toggleClass(this.overLootSaved, "is-warn", failed);
        setText(this.overWaveVal, st("spiral.startWave", { wave: spiral.wave }));
        setText(this.overBestVal, spiral.best > 0 ? st("spiral.startWave", { wave: spiral.best }) : "-");
        setText(this.overPerksVal, String(spiral.picks?.length ?? 0));

        this.overCrewList.replaceChildren(
            ...spiral.members.map((m) =>
                this.makeMemberRow(m.name, m.self, st(m.alive ? "spiral.aliveYes" : "spiral.fallen"), m.alive ? "ok" : "dead")
            )
        );
        setShown(this.overCrewList, spiral.members.length > 0);

        setShown(this.overPerksList, grouped.length > 0);
        if (grouped.length > 0) {
            this.overPerksList.replaceChildren(
                el("span", "sp-owned-label ol-thin", {}, [st("spiral.perksTitleColon")]),
                ...grouped.map(({ id, count }) => this.makeOwnedPerkChip(id, count))
            );
        }

        setShown(this.overXpRow, xpVal !== null);
        if (xpVal !== null) {
            setText(
                this.overXpVal,
                xpVal > 0 ? st("spiral.overXpValue", { xp: xpVal.toLocaleString("en-US") }) : st("spiral.overXpZero")
            );
        }

        const hasLoot = this.runLoot.length > 0;
        setShown(this.overLootGrid, hasLoot);
        setShown(this.overLootEmpty, !hasLoot);
        if (hasLoot) {
            this.overLootGrid.replaceChildren(...this.runLoot.map((item) => makeLootTile(item)));
        }
    }

    private makeMemberRow(name: string, isSelf: boolean, badge: string, tone: "ok" | "wait" | "dead" | "neutral"): HTMLElement {
        const nameSpan = el("span", "sp-member-name ol-thin", { dir: "auto" }, [name || t("hud.unnamed")]);
        const left = el("div", "sp-member-left", {}, [
            nameSpan,
            ...(isSelf ? [el("span", "sp-self-tag ol-thin", {}, [st("spiral.selfTag")])] : []),
        ]);
        const children: HTMLElement[] = [left];
        if (badge) {
            children.push(el("span", `sp-member-badge is-${tone} ol-thin`, {}, [badge]));
        }
        return el("div", `sp-member-row${isSelf ? " is-self" : ""}`, {}, children);
    }

    private makeOwnedPerkChip(id: string, count: number): HTMLElement {
        const { face, dark } = perkColor(id);
        const chip = el("span", "sp-owned-chip ol-thin", { title: formatPerkDescription(id) }, [
            count > 1 ? `${formatPerkName(id)} ×${count}` : formatPerkName(id),
        ]);
        chip.style.setProperty("--pc", face);
        chip.style.setProperty("--pd", dark);
        return chip;
    }

    /** Utility for static preview/inspection: inject accumulated loot without network. */
    public seedRunLootForPreview(items: readonly { kind: string; rarity: number; count: number }[]): void {
        this.runLoot = [];
        mergeRunLoot(this.runLoot, items);
        this.lastOverSig = "";
    }
}
