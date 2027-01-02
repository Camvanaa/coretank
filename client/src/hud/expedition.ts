import {
    ChatChannel,
    xpToNext,
    RARITIES,
    talentCost,
    talentPointsAtLevel,
    type ChatChannelValue,
    type Rarity,
} from "../../../shared/src";
import { EXPEDITION, type BossKind } from "../../../shared/src/catalog/expedition";
import type { ZoneBar, ZoneStake, ZoneState } from "../../../shared/src/expedition";
import { BIOMES, type Area } from "../../../shared/src/layeredMap";
import { layoutOf, zoneMap } from "../../../shared/src/zoneMap";
import { account, adoptUnit, errorText, refreshAccount, updateAccount } from "../account";
import { formatBarrelName, formatMobName, localizeText, t, type MessageKey } from "../i18n";
import type { DiepNetClient } from "../net/client";
import { isSpiralRoom, type HealthRemainder } from "../protocol/state";
import { onCanvasRecover } from "../render/canvasGuard";
import { COVER_COLORS, GROUND } from "../render/groundLooks";
import { fullHealth, shareParts } from "../render/health";
import { discoverShortcut } from "../render/shortcutMemory";
import { resolveZoneId, type ZoneId } from "../render/zoneTheme";
import { closeButton, el, isTouch, noFocus, setShown, setStyle, setText, shade, toggleClass, withIcon } from "../ui/arena/dom";
import { ICONS, SILHOUETTES } from "../ui/arena/icons";
import { ZONE_KEYS, formatKeyCode, type MinimapTier } from "../ui/arena/settings";
import { HealthFill } from "../ui/components/bar";
import { rarityTextColor } from "../ui/components/barrelCell";
import { TalentTree } from "../ui/components/talentTree";
import { getUiRenderContext } from "../ui/components/renderContext";
import { button, icon } from "../ui/home/parts";
import { closePanel, openPanelId, type PanelId as AccountPanelId } from "../ui/panels";
import type { WorldMapViewMode } from "../render/worldMap";
import { isSoloZone } from "./colosseum";
import { DungeonIntroTip, PyramidMazeTimer } from "./dungeonHud";
import { pyramidExploration, safeBiomeMapColor } from "./dungeonMap";
import { closeFieldGear, fieldGear, isFieldGearOpen, tickFieldGear } from "./fieldGear";
import { isBossBarRelevant, selectVisibleZoneBars } from "./zoneBars";
import { checkpointName } from "./waypoints";
import { StoryHud } from "./story";
import { ZoneMapOverlay } from "./zoneMapOverlay";

const BOSS_BANNER_DURATION_MS = 4500;
const PLACE_DWELL_MS = 180;
const PLACE_COOLDOWN_MS = 12_000;
const PLACE_SHOW_MS = 2600;
const PLACE_FADE_MS = 380;

type PanelId = keyof typeof ZONE_KEYS | "etch";
type ZoneBarEntry = ZoneBar & { remainder?: HealthRemainder };

class ZoneBarCard {
    private readonly name = el("span", "zone-boss-name ol-thin");
    private readonly phase = el("span", "zone-boss-phase ol-thin", { hidden: true });
    private readonly fill = new HealthFill();
    private readonly ticks = el("span", "zone-boss-ticks", { hidden: true });
    private readonly pct = el("span", "zone-boss-pct ol-thin");
    private readonly track = el("div", "zone-boss-track", { role: "progressbar", "aria-valuemin": "0" }, [
        this.fill.root,
        this.ticks,
        this.pct,
    ]);
    private readonly stake = el("span", "zone-boss-stake ol-thin", { hidden: true });
    public readonly root = el("div", "zone-boss-card", { hidden: true }, [
        el("div", "zone-boss-head", {}, [withIcon(el("span", "zone-boss-icon"), ICONS.boss), this.name, this.phase]),
        this.track,
        this.stake,
    ]);
    private readonly parts = fullHealth();
    private rendered?: ZoneBarEntry;
    private renderedStake?: ZoneStake;

    public hide(): void {
        setShown(this.root, false);
    }

    public invalidate(): void {
        this.rendered = this.renderedStake = undefined;
    }

    public render(bar: ZoneBarEntry, stake: ZoneStake | undefined, now: number): void {
        setShown(this.root, true);
        setShown(this.stake, Boolean(stake));
        if (stake && stake !== this.renderedStake) {
            const { dealt, need, squad } = stake;
            this.renderedStake = stake;
            setText(this.stake, t(squad ? "zone.stakeSquad" : "zone.stake", { dealt: dealt ? (dealt / 10).toFixed(1) : 0, need: need / 10 }));
            toggleClass(this.stake, "is-met", dealt >= need);
        }
        const { color } = RARITIES[bar.rarity] ?? RARITIES[0];
        const parts = shareParts(bar.max > 0 ? bar.hp / bar.max : 0, bar.remainder, now, this.parts);
        this.fill.set(parts, color);
        if (this.rendered === bar) return;
        this.rendered = bar;

        const isBoss = bar.phase !== undefined;
        const thresholds = !isBoss
            ? []
            : bar.rarity === 7
                ? bar.kind === "champion" ? EXPEDITION.champion.superThresholds : EXPEDITION.citadel.superThresholds
                : EXPEDITION.bosses[bar.kind as BossKind]?.thresholds ?? [];
        if (this.ticks.childElementCount !== thresholds.length) {
            this.ticks.replaceChildren(...thresholds.map(() => el("i")));
        }
        setShown(this.ticks, thresholds.length > 0);
        thresholds.forEach((pct, i) => setStyle(this.ticks.children[i] as HTMLElement, "left", `${pct}%`));

        setText(this.name, formatMobName(bar.kind, bar.rarity));
        setStyle(this.name, "color", rarityTextColor(bar.rarity as Rarity));
        setShown(this.phase, isBoss);
        if (bar.phase !== undefined) setText(this.phase, t("zone.phase", { phase: bar.phase }));
        setText(this.pct, `${Math.ceil(parts.health * 100)}%`);
        this.track.setAttribute("aria-valuemax", String(Math.round(bar.max)));
        this.track.setAttribute("aria-valuenow", String(Math.round(bar.hp)));
        setStyle(this.root, "--bc", color);
    }
}

/** The column at the bottom left, from top to bottom (after florr: Bag, Talents, Craft, Programmable Barrels, plus Field Loadouts). */
const PANELS: readonly { id: PanelId; className: string; svg: string; label: MessageKey }[] = [
    { id: "bag", className: "zone-bag-open", svg: SILHOUETTES.bag, label: "inventory.title" },
    { id: "stats", className: "zone-stat-toggle", svg: SILHOUETTES.talents, label: "zone.statsTitle" },
    { id: "craft", className: "zone-craft-open", svg: SILHOUETTES.craft, label: "panel.craft" },
    { id: "etch", className: "zone-etch-open", svg: SILHOUETTES.etch, label: "etch.title" },
    { id: "gear", className: "zone-gear-open", svg: SILHOUETTES.wrench, label: "gear.title" },
];

export class ExpeditionHud {
    /** ArenaHud puts it under the minimap. */
    public readonly title = el("div", "zone-title ol", { hidden: true });
    public readonly mazeTimer = new PyramidMazeTimer();
    public readonly dungeonTip = new DungeonIntroTip();
    public readonly story: StoryHud;
    public get storyTask(): HTMLButtonElement { return this.story.task; }
    public get storyTrack(): HTMLButtonElement { return this.story.track; }
    private readonly buttons = new Map<PanelId, { btn: HTMLButtonElement; key: HTMLElement }>();
    private readonly column = el("nav", "zone-column");
    private readonly pointsBadge = el("span", "hm-corner-badge is-points ol-thin", { hidden: true });

    private readonly barCards = [new ZoneBarCard(), new ZoneBarCard()] as const;
    public readonly bossBar = el("div", "zone-boss", { hidden: true }, this.barCards.map((card) => card.root));
    public readonly bossBanner = el("div", "zone-boss-banner", { hidden: true });
    public readonly placeBanner = el("div", "zone-place-banner ol", {
        hidden: true,
        role: "status",
        "aria-live": "polite",
    });
    public readonly mapOverlay: ZoneMapOverlay;

    private readonly tree = new TalentTree({
        buy: (ids) => this.changeTalents("buy", ids[ids.length - 1]),
        remove: (ids) => this.changeTalents("remove", ids[0]),
        reset: () => this.changeTalents("reset"),
        refusal: () => (this.net.state.zone?.atCheckpoint ? null : t("tree.checkpointOnly")),
        close: () => this.toggle("stats"),
    });
    private readonly xpProgress = el("progress", "zone-xp-sr", { max: "1", value: "0" });


    public readonly root: HTMLElement;
    public readonly statPanel = el("section", "zone-panel zone-stat-panel tt-panel", { hidden: true }, [this.tree.root]);
    /** Parts an open in-game panel may cut through; ArenaHud hides the ones it touches. */
    public readonly parts: readonly HTMLElement[];

    private barHeightKey = "";
    private announcedBossKey = "";
    private bossBannerUntil = 0;
    private readonly banners: {heading:string; text:string; rarity:number}[] = [];
    private placeZoneId = "";
    private currentPlaceKey = "";
    private isGateKnown = false;
    private pendingPlaceKey = "";
    private pendingPlaceSince = 0;
    private lastShownPlaceKey = "";
    private readonly placeCooldown = new Map<string, number>();
    private placeShowUntil = 0;
    private placeHideAt = 0;
    private lastPlaceClearanceMs = 0;
    private cachedStoryClearance = 0;
    private lastStoryClearanceMs = 0;
    private lastStoryClearanceMask = -1;
    private squad?: typeof this.net.state.squad;
    private previous?: ZoneState;
    private previousBuild?: ReturnType<ExpeditionHud["build"]>;
    private statsOpen = false;
    private statRenderedOpen = false;
    private statHideTimer = 0;
    private shownPanel: PanelId | AccountPanelId | null = null;
    private bagCollected = 0;
    private nextBagRead = 0;
    /** Purchases go to the server one after the other, however quickly they are clicked. */
    private purchases: Promise<unknown> = Promise.resolve();
    /** Set between leaving the zone and the answer from the home page connection. */
    private leaving = false;
    private wasVisible = false;
    private lastTitleZoneId: ZoneId | null = null;
    private lastTitleArea: unknown = undefined;
    private lastTitleShortcut = false;
    private cornerTier: MinimapTier;
    private hoverExpanded = false;
    private altHeld = false;
    private openedViaTouchCycle = false;

    constructor(
        private readonly net: DiepNetClient,
        private readonly blocked: () => boolean,
        /** Whether the player has put a skill, the auto turret, or the map on this key, which then wins. */
        private readonly isBound: (code: string) => boolean,
        private readonly openAccountPanel: (id: AccountPanelId, tab?: "mobs" | "lore") => void,
        private readonly getMapKey: () => string,
        private readonly getTopClearance: () => number,
        onSpiralDock?: () => void,
        private readonly onDockOpen?: () => void,
        initialTier: MinimapTier = "small",
        private readonly onSaveTier?: (tier: MinimapTier) => void
    ) {
        this.cornerTier = initialTier;
        this.mapOverlay = new ZoneMapOverlay(
            () => this.closeMap(),
            (zone, checkpoint) => {
                this.net.travelTo(zone, checkpoint);
                this.closeMap();
            },
            onSpiralDock,
            (hovered) => {
                if (!this.blocked()) this.setMinimapHovered(hovered);
            },
            (touch) => {
                if (!this.blocked()) this.onMinimapClick(touch);
            }
        );
        this.story = new StoryHud(
            () => this.openLore(),
            (zone, x, y) => this.openMapAt(zone, x, y)
        );
        for (const { id, className, svg } of PANELS) {
            const key = el("span", "hm-key ol-thin", { "aria-hidden": "true" });
            const btn = button(`hm-corner zone-btn is-${id} ${className}`, () => this.toggle(id), [icon(svg, "hm-sil"), key]);
            if (id === "stats") btn.append(this.pointsBadge);
            this.buttons.set(id, { btn, key });
            this.column.append(btn);
        }
        this.syncButtons();

        this.root = el("div", "zone-hud", { hidden: true }, [
            this.xpProgress,
            this.column,
            this.statPanel,
            this.bossBar,
            this.bossBanner,
            this.placeBanner,
            this.story.strip,
            this.dungeonTip.root,
        ]);

        this.parts = [
            this.column,
            this.bossBar,
            this.bossBanner,
            this.placeBanner,
            this.story.strip,
            this.dungeonTip.root,
        ];

        window.addEventListener("keydown", (e) => this.onKeyDown(e));
        window.addEventListener("keyup", (e) => this.onKeyUp(e), true);
        window.addEventListener("blur", () => this.clearTransientMapState());
        document.addEventListener("visibilitychange", () => {
            if (document.hidden) this.clearTransientMapState();
        });
        // The open tree has the arrow keys; WASD still drives
        const treeKey = (e: KeyboardEvent) => {
            if (!this.statsOpen || this.root.hidden || this.blocked() || e.target instanceof HTMLInputElement) return;
            if (!this.tree.handleKey(e)) return;
            e.preventDefault();
            e.stopImmediatePropagation();
        };
        window.addEventListener("keydown", treeKey, true);
        window.addEventListener("keyup", treeKey, true);
        onCanvasRecover(() => {
            if (this.statsOpen && this.net.state.zone) this.renderStatPanel(this.net.state.zone);
        });
    }

    private clearTransientMapState(): void {
        this.hoverExpanded = false;
        if (this.altHeld) {
            this.altHeld = false;
            this.mapOverlay.setTempDifficulty(false);
        }
    }

    private isAltCode(code: string): boolean {
        return code === "AltLeft" || code === "AltRight";
    }

    private isEditableTarget(target: EventTarget | null): boolean {
        return (
            target instanceof HTMLInputElement ||
            target instanceof HTMLTextAreaElement ||
            target instanceof HTMLSelectElement ||
            Boolean(target instanceof HTMLElement && target.isContentEditable)
        );
    }

    private onKeyUp(e: KeyboardEvent): void {
        if (!this.altHeld || !this.isAltCode(e.code)) return;
        e.preventDefault();
        this.altHeld = false;
        this.mapOverlay.setTempDifficulty(false);
    }

    private onKeyDown(e: KeyboardEvent): void {
        if (
            this.root.hidden ||
            isSpiralRoom(this.net.state) ||
            this.blocked() ||
            e.defaultPrevented ||
            e.isComposing ||
            e.keyCode === 229 ||
            this.isEditableTarget(e.target)
        ) {
            return;
        }
        // Hold Alt to temporarily preview difficulty colours on Small, Medium, and Large maps.
        if (this.isAltCode(e.code) && !e.ctrlKey && !e.metaKey && !this.isBound(e.code)) {
            if (this.isThreeTierActive || this.mapOverlay.isOpen) {
                e.preventDefault();
                if (!this.altHeld) {
                    this.altHeld = true;
                    this.mapOverlay.setTempDifficulty(true);
                }
            }
            return;
        }
        if (e.repeat || e.ctrlKey || e.metaKey) return;
        if (this.mapOverlay.isOpen && (e.key === "Escape" || e.code === "Escape")) {
            e.preventDefault();
            e.stopImmediatePropagation();
            this.closeMap();
            return;
        }
        // Allow cycling map tiers even while Alt is held for live difficulty comparison.
        if (e.code === this.getMapKey()) {
            e.preventDefault();
            this.cycleMapKey();
            return;
        }
        if (e.altKey) return;
        if (e.code === ZONE_KEYS.book && !this.isBound(e.code)) {
            e.preventDefault();
            this.toggleTopAccountPanel("book");
            return;
        }
        const panel = PANELS.find(({ id }) => id in ZONE_KEYS && ZONE_KEYS[id as keyof typeof ZONE_KEYS] === e.code);
        if (panel && !this.isBound(e.code)) {
            e.preventDefault();
            this.toggle(panel.id);
        }
    }

    /** True in co-op surface regions and dungeons (`anthill`, `pyramid`); false in Colosseum, Spiral, Sandbox, and PvP. */
    public get isThreeTierActive(): boolean {
        if (this.root.hidden || isSpiralRoom(this.net.state) || !this.net.state.isAlive()) return false;
        const zoneId = resolveZoneId(this.net.state.serverGamemode);
        return Boolean(zoneId && !isSoloZone(zoneId));
    }

    public get savedCornerTier(): MinimapTier {
        return this.cornerTier;
    }

    public get effectiveCornerTier(): MinimapTier {
        return this.cornerTier === "medium" || this.hoverExpanded ? "medium" : "small";
    }

    public get effectiveMapTier(): "small" | "medium" | "large" {
        if (this.mapOverlay.isOpen) return "large";
        return this.effectiveCornerTier;
    }

    public get cornerViewMode(): WorldMapViewMode {
        return this.altHeld ? "difficulty" : "biome";
    }

    public get isAltDifficultyHeld(): boolean {
        return this.altHeld;
    }

    /** Temporarily expands Small minimap to Medium while hovered with a fine pointer; collapses on leave. */
    public setMinimapHovered(hovered: boolean): void {
        if (!hovered) {
            this.hoverExpanded = false;
            return;
        }
        if (this.isThreeTierActive && !this.mapOverlay.isOpen && this.cornerTier === "small") {
            this.hoverExpanded = true;
        }
    }

    /** On phones the talent tree covers the match. */
    public get isTreeCovering(): boolean {
        return this.statsOpen && !this.root.hidden && (window.innerWidth <= 600 || (isTouch() && window.innerHeight <= 520));
    }

    public get isMapOpen(): boolean {
        return this.mapOverlay.isOpen;
    }

    private setSavedCornerTier(tier: MinimapTier): void {
        if (this.cornerTier === tier) return;
        this.cornerTier = tier;
        this.onSaveTier?.(tier);
    }

    private openLargeMap(fromTouchCycle: boolean): void {
        this.closePanels();
        this.openedViaTouchCycle = fromTouchCycle;
        this.hoverExpanded = false;
        this.onDockOpen?.();
        this.placeBanner.hidden = true;
        this.placeBanner.classList.remove("is-fading");
        this.mapOverlay.setTempDifficulty(this.altHeld);
        this.mapOverlay.setOpen(true);
    }

    public closeMap(forceTier?: MinimapTier): void {
        const wasTouchCycle = this.openedViaTouchCycle;
        this.openedViaTouchCycle = false;
        this.hoverExpanded = false;
        if (!this.mapOverlay.isOpen) return;
        this.mapOverlay.setOpen(false);
        if (forceTier) {
            this.setSavedCornerTier(forceTier);
        } else if (wasTouchCycle) {
            // Touch has no M key: closing Large via × completes Small -> Medium -> Large -> Small.
            this.setSavedCornerTier("small");
        }
    }

    /** Map key (default M): cycles Small -> Medium -> Large -> Small in three-tier zones; toggles Large in Colosseum. */
    public cycleMapKey(): void {
        if (this.root.hidden || isSpiralRoom(this.net.state) || !this.net.state.isAlive() || !resolveZoneId(this.net.state.serverGamemode)) return;
        if (!this.isThreeTierActive) {
            if (this.mapOverlay.isOpen) this.closeMap();
            else this.openLargeMap(false);
            return;
        }
        if (this.mapOverlay.isOpen) {
            this.closeMap("small");
            return;
        }
        if (this.cornerTier === "small") {
            this.hoverExpanded = false;
            this.setSavedCornerTier("medium");
            return;
        }
        this.openLargeMap(false);
    }

    /** Clicking/tapping the top-right minimap: touch cycles Small -> Medium -> Large; desktop opens Large directly. */
    public onMinimapClick(touch: boolean): void {
        if (this.root.hidden || isSpiralRoom(this.net.state) || !this.net.state.isAlive() || !resolveZoneId(this.net.state.serverGamemode)) return;
        if (!this.isThreeTierActive) {
            if (this.mapOverlay.isOpen) this.closeMap();
            else this.openLargeMap(false);
            return;
        }
        if (touch) {
            if (this.cornerTier === "small") {
                this.hoverExpanded = false;
                this.setSavedCornerTier("medium");
            } else {
                this.openLargeMap(true);
            }
            return;
        }
        this.openLargeMap(false);
    }

    public toggleMap(): void {
        this.cycleMapKey();
    }

    public openMapAt(zone: ZoneId, x: number, y: number): void {
        if (this.root.hidden || isSpiralRoom(this.net.state) || !this.net.state.isAlive() || !resolveZoneId(this.net.state.serverGamemode)) return;
        this.closePanels();
        this.onDockOpen?.();
        this.placeBanner.hidden = true;
        this.placeBanner.classList.remove("is-fading");
        this.mapOverlay.setTempDifficulty(this.altHeld);
        this.mapOverlay.openOn(zone, x, y);
    }

    public get isPanelOpen(): boolean {
        return this.openPanel() !== null;
    }

    private openPanel(): PanelId | AccountPanelId | null {
        const id = openPanelId();
        if (id) return id;
        if (isFieldGearOpen()) return "gear";
        return this.statsOpen ? "stats" : null;
    }

    /** Nothing of the zone stands at the top centre. */
    public get isTopFree(): boolean {
        return this.bossBar.hidden && this.bossBanner.hidden && this.placeBanner.hidden && this.story.strip.hidden && this.dungeonTip.root.hidden && !this.isPanelOpen;
    }

    public openLore(): void {
        if (!account || !this.net.state.zone) return;
        this.closePanels();
        this.openAccountPanel("lore");
        this.syncPanels();
    }

    public toggleTopAccountPanel(id: "lore" | "book" | "shop"): void {
        if (!account || !this.net.state.zone) return;
        const current = openPanelId();
        this.closePanels();
        if (current === id) return;
        this.openAccountPanel(id);
        this.syncPanels();
    }

    public closePanels(): void {
        closePanel();
        closeFieldGear();
        this.statsOpen = false;
        this.hoverExpanded = false;
        this.openedViaTouchCycle = false;
        this.mapOverlay.setOpen(false);
        this.syncPanels();
    }

    private toggle(id: PanelId): void {
        const open = this.openPanel();
        this.closePanels();
        if (open === id) return;
        this.onDockOpen?.();
        if (id === "gear") fieldGear(this.net);
        else if (id === "stats") this.statsOpen = true;
        else if (account && this.net.state.zone) this.openAccountPanel(id as AccountPanelId);
        this.syncPanels();
    }

    private syncStatPanelMotion(): void {
        if (this.statsOpen === this.statRenderedOpen) return;
        this.statRenderedOpen = this.statsOpen;
        window.clearTimeout(this.statHideTimer);
        const instant =
            document.documentElement.dataset.motion === "off" ||
            window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        if (this.statsOpen) {
            this.statPanel.classList.remove("is-closing");
            setShown(this.statPanel, true);
            void this.statPanel.offsetWidth;
            this.statPanel.classList.add("is-open");
        } else if (instant) {
            this.statPanel.classList.remove("is-open", "is-closing");
            setShown(this.statPanel, false);
        } else {
            this.statPanel.classList.remove("is-open");
            this.statPanel.classList.add("is-closing");
            this.statHideTimer = window.setTimeout(() => {
                if (!this.statsOpen) {
                    this.statPanel.classList.remove("is-closing");
                    setShown(this.statPanel, false);
                }
            }, 105);
        }
    }

    /** Panels also close by themselves (Escape, their ×), so this runs every frame. */
    private syncPanels(): void {
        this.syncStatPanelMotion();
        const open = this.openPanel();
        if (open === this.shownPanel) return;
        this.shownPanel = open;
        for (const [id, { btn }] of this.buttons) btn.setAttribute("aria-expanded", String(id === open));
        const hud = this.root.parentElement;
        if (hud) toggleClass(hud, "has-dock", open !== null);
    }

    /** What is collected while the bag or the wall for crafting is open appears in it, with at most one read per second. */
    private syncBag(now: number): void {
        const { collected } = this.net.state.groundDrops;
        if (collected === this.bagCollected || now < this.nextBagRead) return;
        this.bagCollected = collected;
        if (this.shownPanel !== "bag" && this.shownPanel !== "craft" && this.shownPanel !== "etch") return;
        this.nextBagRead = now + 1000;
        refreshAccount().catch(() => {});
    }

    /** Names and keys on the buttons, again after a change of language or key bindings. */
    public syncButtons(): void {
        for (const { id, label } of PANELS) {
            const { btn, key } = this.buttons.get(id)!;
            const code = id in ZONE_KEYS ? ZONE_KEYS[id as keyof typeof ZONE_KEYS] : "";
            const name = code && !this.isBound(code) ? formatKeyCode(code) : "";
            setText(key, name);
            setShown(key, Boolean(name));
            btn.title = name ? `${t(label)} (${name})` : t(label);
            btn.setAttribute("aria-label", t(label));
        }
    }

    public applyLocale(): void {
        this.syncButtons();
        this.tree.applyLocale();
        this.mapOverlay.applyLocale();
        this.story.applyLocale();
        this.mazeTimer.applyLocale();
        this.dungeonTip.applyLocale();
        this.previous = undefined;
        for (const card of this.barCards) card.invalidate();
        this.barHeightKey = "";
        this.squad = undefined;
        this.lastTitleZoneId = null;
        this.lastTitleArea = undefined;
    }

    private resetPlaceBanner(): void {
        this.placeZoneId = "";
        this.currentPlaceKey = "";
        this.pendingPlaceKey = "";
        this.pendingPlaceSince = 0;
        this.lastShownPlaceKey = "";
        this.placeCooldown.clear();
        this.placeShowUntil = 0;
        this.placeHideAt = 0;
        this.placeBanner.hidden = true;
        this.placeBanner.classList.remove("is-fading");
    }

    private updatePlaceBanner(
        zoneId: string,
        area: Area | undefined,
        /** Where nobody may fire: the banner names this rule instead of the place. */
        safe: "shortcut" | "gate" | undefined,
        isBossArea: boolean,
        now: number,
        reducedMotion: boolean
    ): void {
        if (this.placeZoneId !== zoneId) {
            this.resetPlaceBanner();
            this.placeZoneId = zoneId;
        }
        if (area) {
            const key = safe ?? (area.name ? `area:${area.name.en}` : `biome:${area.biome}`);
            const show = (): void => {
                const cover = GROUND[area.biome]?.cover;
                const color = isBossArea
                    ? "#d85258"
                    : safe === "shortcut" && cover
                      ? COVER_COLORS[cover]
                      : safeBiomeMapColor(area.biome);
                setStyle(this.placeBanner, "--pb", color);
                setStyle(this.placeBanner, "--pd", shade(color));
                setText(this.placeBanner, safe ? t(`zone.${safe}Rule`) : localizeText(area.name ?? BIOMES[area.biome]));
                this.placeBanner.classList.remove("is-fading");
                if (this.mapOverlay.isOpen) return;
                this.placeBanner.hidden = false;
                this.placeShowUntil = now + PLACE_SHOW_MS;
                this.placeHideAt = now + PLACE_SHOW_MS + (reducedMotion ? 0 : PLACE_FADE_MS);
            };
            if (!this.currentPlaceKey) {
                // Seed initial spawn location silently without popping a banner.
                this.currentPlaceKey = key;
                this.lastShownPlaceKey = key;
                this.placeCooldown.set(key, now);
                // Everybody starts at a checkpoint; once is enough to know why the guns are silent.
                if (safe === "gate" && !this.isGateKnown) {
                    this.isGateKnown = true;
                    show();
                }
            } else if (key === this.currentPlaceKey) {
                this.pendingPlaceKey = "";
            } else if (this.pendingPlaceKey !== key) {
                this.pendingPlaceKey = key;
                this.pendingPlaceSince = now;
            } else if (now - this.pendingPlaceSince >= PLACE_DWELL_MS) {
                // Record exit time on the place being left so hugging its border never re-triggers it.
                this.placeCooldown.set(this.currentPlaceKey, now);
                this.currentPlaceKey = key;
                this.pendingPlaceKey = "";
                const lastAt = this.placeCooldown.get(key) ?? -Infinity;
                if (key !== this.lastShownPlaceKey && now - lastAt >= PLACE_COOLDOWN_MS) {
                    this.lastShownPlaceKey = key;
                    this.placeCooldown.set(key, now);
                    show();
                }
            }
        }

        if (this.placeBanner.hidden) {
            this.lastPlaceClearanceMs = 0;
            return;
        }
        if (this.mapOverlay.isOpen || now >= this.placeHideAt) {
            this.placeBanner.hidden = true;
            this.placeBanner.classList.remove("is-fading");
            this.lastPlaceClearanceMs = 0;
            return;
        }
        toggleClass(this.placeBanner, "is-fading", !reducedMotion && now >= this.placeShowUntil);

        if (now - this.lastPlaceClearanceMs < 250) return;
        this.lastPlaceClearanceMs = now;

        // Stay cleanly below the Boss bar, Boss banner, story strip, and any active toasts.
        const hudRect = this.root.parentElement?.getBoundingClientRect();
        const hudTop = hudRect?.top ?? 0;
        const hudHeight = hudRect?.height ?? window.innerHeight;
        let minBottom = this.getTopClearance();
        for (const topEl of [this.bossBar, this.bossBanner, this.story.strip, this.dungeonTip.root]) {
            if (!topEl.hidden && topEl.offsetHeight > 0) {
                minBottom = Math.max(minBottom, topEl.getBoundingClientRect().bottom - hudTop);
            }
        }
        // On short desktop viewports (e.g. 960x540), yield transient place banner when top combat bars already stack deep.
        if (hudHeight > 0 && hudHeight <= 600 && minBottom > hudHeight * 0.3) {
            this.placeBanner.hidden = true;
            this.placeBanner.classList.remove("is-fading");
            return;
        }
        setStyle(this.placeBanner, "--place-clear", minBottom > 0 ? `${Math.round(minBottom + 8)}px` : "0px");
    }

    private measureStoryClearance(now: number): number {
        const mask = (this.bossBar.hidden ? 0 : 1) | (this.bossBanner.hidden ? 0 : 2);
        if (mask === this.lastStoryClearanceMask && now - this.lastStoryClearanceMs < 250) {
            return this.cachedStoryClearance;
        }
        this.lastStoryClearanceMask = mask;
        this.lastStoryClearanceMs = now;
        let minBottom = this.getTopClearance();
        if (mask !== 0) {
            const hudTop = this.root.parentElement?.getBoundingClientRect().top ?? 0;
            for (const topEl of [this.bossBar, this.bossBanner]) {
                if (!topEl.hidden && topEl.offsetHeight > 0) {
                    minBottom = Math.max(minBottom, topEl.getBoundingClientRect().bottom - hudTop);
                }
            }
        }
        this.cachedStoryClearance = minBottom;
        return minBottom;
    }

    /** Before the player leaves for the home page: it shows the unit as the zone last reported it. */
    public beforeLeaving(): void {
        const unit = this.net.state.zone?.unit;
        if (!unit) return;
        closePanel();
        adoptUnit(unit);
        this.leaving = true;
    }

    /** Writes a line of the game itself into the chat log. */
    public notice(text: string, channel: ChatChannelValue): void {
        this.net.state.pushSystemLine(t("zone.system"), text, channel, performance.now());
    }

    private isBossRelevantToPlayer(boss: ZoneBar, playerX: number, playerY: number): boolean {
        return isBossBarRelevant(boss, {
            playerX,
            playerY,
            inBossArena: zoneMap(this.net.state.serverGamemode).inBossArena(playerX, playerY, EXPEDITION.arena.margin),
            entities: this.net.state.entityList,
        });
    }

    private hideBars(): void {
        for (const card of this.barCards) card.hide();
        setShown(this.bossBar, false);
    }

    private announceCheckpoints(zoneId: ZoneId): void {
        for (const index of this.net.state.openedCheckpoints.splice(0)) {
            const name = checkpointName(zoneId, index);
            if (name) this.notice(t("zone.checkpointOpened", { name }), 0);
        }
    }

    private consumeSuperEvents(zoneId: ZoneId | null, spiralRoom: boolean, inLobby: boolean, now: number): void {
        const queue = this.net.state.superEvents;
        if (!queue.length) return;
        const localZone = !spiralRoom && this.net.state.zone ? zoneId : null;
        for (const news of queue.splice(0)) {
            if (news.type === "craft") {
                if (inLobby) continue;
                const player = news.name || t("hud.unnamed");
                const barrel = formatBarrelName(news.kind, news.rarity);
                const text = news.count > 1
                    ? t("world.superCraftedMany", { name: player, barrel, count: news.count })
                    : t("world.superCrafted", { name: player, barrel });
                this.net.state.pushSystemLine(t("zone.system"), text, ChatChannel.World, now);
                continue;
            }
            const { zone, kind, rarity, event, x, y, names } = news;
            const here = localZone === zone;
            const name = formatMobName(kind, rarity);
            const heading = t(`mode.${zone}` as MessageKey);
            if (event === "destroyed") {
                if (inLobby) continue;
                const text = names?.length
                    ? t("zone.superDestroyed", { name, names: names.map((n) => n || t("hud.unnamed")).join(", ") })
                    : t("zone.superGone", { name });
                this.net.state.pushSystemLine(
                    t("zone.system"),
                    here ? text : t("zone.superRemote", { zone: heading, text }),
                    ChatChannel.World,
                    now
                );
                if (here) this.banners.push({ heading, text, rarity });
                continue;
            }
            if (!localZone) {
                // A spawn sends the Supers of the zone before the zone state
                if (!spiralRoom) queue.push(news);
                continue;
            }
            let text: string;
            if (event === "appeared" && here && x !== undefined && y !== undefined) {
                const map = zoneMap(zone);
                const area = map.layers.area(
                    Math.floor((x + map.width / 2) / map.size),
                    Math.floor((y + map.height / 2) / map.size)
                );
                text = t("zone.superAppeared", { name, place: localizeText(area.name ?? BIOMES[area.biome]) });
            } else if (event === "appeared") {
                text = t("zone.superAway", { name });
            } else {
                text = t("zone.superLeft", { name });
            }
            this.net.state.pushSystemLine(
                t("zone.system"),
                here ? text : t("zone.superRemote", { zone: heading, text }),
                ChatChannel.Room,
                now
            );
            if (here) this.banners.push({ heading, text, rarity });
        }
    }

    private showBossBanner(heading:string, text:string, rarity:number, now: number): void {
        const title = el("span", "zone-boss-banner-kicker ol-thin", {}, [heading]);
        const msg = el("span", "zone-boss-banner-msg ol", {}, [text]);
        msg.style.color = rarityTextColor(rarity as Rarity);
        this.bossBanner.style.setProperty("--bc", RARITIES[rarity]?.color ?? "#f14e54");
        this.bossBanner.replaceChildren(
            withIcon(el("span", "zone-boss-banner-icon"), ICONS.boss),
            el("div", "zone-boss-banner-text", {}, [title, msg])
        );
        this.bossBanner.hidden = false;
        this.bossBannerUntil = now + BOSS_BANNER_DURATION_MS;
        // Phones stack the chat log under the banner
        const hud = this.root.parentElement;
        if (hud) setStyle(hud, "--zone-banner-h", `${this.bossBanner.offsetHeight}px`);
        this.lastStoryClearanceMask = -1;
    }

    /** The chat log and the field gear sit outside this HUD, so the shared root carries what they must clear. */
    private syncBossClasses(visibleBars: readonly ZoneBarEntry[] = []): void {
        const hud = this.root.parentElement;
        if (!hud) return;
        const shown = !this.bossBar.hidden;
        toggleClass(hud, "has-zone-boss", shown);
        toggleClass(hud, "has-zone-banner", !this.bossBanner.hidden);
        const key = shown ? visibleBars.map((b) => `${b.kind}:${b.rarity}:${b.phase !== undefined ? 1 : 0}:${this.net.state.zoneStakes.some((s) => s.kind === b.kind) ? 1 : 0}`).join(",") : "";
        if (key !== this.barHeightKey) {
            this.barHeightKey = key;
            setStyle(hud, "--zone-boss-h", `${shown ? this.bossBar.offsetHeight : 0}px`);
            this.lastStoryClearanceMask = -1;
        }
    }

    private updateSquad(): void {
        const { squad } = this.net.state;
        if (squad === this.squad) return;
        this.squad = squad;
        for (const event of squad?.events.splice(0) ?? []) {
            this.notice(
                t(`squad.${event.type}`, { name: event.name || t("hud.unnamed"), level: event.level ?? 0 }),
                2
            );
        }
    }

    private changeTalents(action: string, value = ""): void {
        const change = async () => {
            const { zone } = this.net.state;
            if (!zone) return;
            await updateAccount("talents", { unit: zone.unit.id, loadout: zone.loadout, action, value, inUse: zone.loadout });
            this.net.refreshGear();
        };
        this.purchases = this.purchases.then(change).catch((e) => this.tree.say(errorText(e)));
    }

    private build() {
        const { builds, camera } = this.net.state;
        return camera && builds.get(camera.tank);
    }

    private renderStatPanel(state: ZoneState): void {
        const { unit } = state;
        const free = talentPointsAtLevel(unit.level, unit.storyPoints) - talentCost(unit.talents);
        setShown(this.pointsBadge, free > 0);
        setText(this.pointsBadge, String(free));
        this.xpProgress.max = xpToNext(unit.level);
        this.xpProgress.value = unit.xp;
        this.tree.update({ core: unit.core, level: unit.level, storyPoints: unit.storyPoints, owned: unit.talents, weapons: this.build()?.weapons ?? [] });
    }

    public update(alive: boolean, now = performance.now(), dpr = 1, reducedMotion = false, viewH = 0, inLobby = false): void {
        const state = this.net.state.zone;
        const spiralRoom = isSpiralRoom(this.net.state);
        const zoneId = resolveZoneId(this.net.state.serverGamemode);
        this.consumeSuperEvents(zoneId, spiralRoom, inLobby, now);
        if (spiralRoom) {
            this.closePanels();
            this.resetPlaceBanner();
            this.banners.length = 0;
            this.bossBannerUntil = 0;
            this.announcedBossKey = "";
            this.wasVisible = false;
            this.title.hidden = true;
            this.mazeTimer.update(null, false);
            this.dungeonTip.update(null, false, false, () => 0);
            this.column.hidden = true;
            window.clearTimeout(this.statHideTimer);
            this.statsOpen = false;
            this.statRenderedOpen = false;
            this.statPanel.classList.remove("is-open", "is-closing");
            this.statPanel.hidden = true;
            this.bossBanner.hidden = true;
            this.story.update(this.net.state, null, false, false, now, () => 0);
            const hud = this.root.parentElement;
            if (hud) toggleClass(hud, "is-expedition", false);
            this.updateSquad();
            const { zoneBars: bars, zoneStakes } = this.net.state;
            const showBars = alive || this.net.state.spiral?.phase === "wave";
            const visibleBars = showBars ? bars.slice(0, this.barCards.length) : [];
            for (let i = 0; i < this.barCards.length; i++) {
                const bar = visibleBars[i];
                if (bar) this.barCards[i].render(bar, zoneStakes.find((s) => s.kind === bar.kind), now);
                else this.barCards[i].hide();
            }
            setShown(this.bossBar, visibleBars.length > 0);
            this.root.hidden = visibleBars.length === 0;
            this.syncBossClasses(visibleBars);
            return;
        }
        this.column.hidden = false;
        const visible = alive && Boolean(state) && Boolean(zoneId);
        this.root.hidden = this.title.hidden = !visible;

        const hud = this.root.parentElement;
        if (hud) {
            toggleClass(hud, "is-expedition", Boolean(zoneId));
        }
        if (visible !== this.wasVisible) {
            this.wasVisible = visible;
            // The death screen needs the room, and after the respawn nothing should cover the game
            if (!visible) {
                this.clearTransientMapState();
                this.closePanels();
                this.resetPlaceBanner();
            } else if (!account?.bestiary) refreshAccount().catch(() => {});
        }

        // The zone has saved the last kills and pickups by the time the new connection is accepted
        if (this.leaving && this.net.state.accepted) {
            this.leaving = false;
            refreshAccount().catch(() => {});
        }

        this.updateSquad();

        // Boss spawn announcement (chat + prominent banner) triggers on boss arrival,
        // while the top health bars show only when the Boss or Super is relevant to the player.
        const { zoneBars: bars, zoneStakes } = this.net.state;
        const boss = bars.find((bar) => bar.phase !== undefined);
        if (!boss || !zoneId) {
            this.announcedBossKey = "";
        }
        if (zoneId && state) {
            this.announceCheckpoints(zoneId);
        } else {
            this.banners.length = 0;
            this.bossBanner.hidden = true;
            this.bossBannerUntil = 0;
        }
        if (visible && boss && boss.rarity !== 7) {
            const bossKey = `${zoneId}:${boss.kind}:${boss.rarity}`;
            if (this.announcedBossKey !== bossKey) {
                this.announcedBossKey = bossKey;
                const name = formatMobName(boss.kind, boss.rarity);
                const text = t("zone.boss", { name });
                this.notice(text, 0);
                this.banners.push({heading:t("zone.bossBannerTitle"),text,rarity:boss.rarity});
            }
        }

        if (this.bossBannerUntil > 0 && now >= this.bossBannerUntil) {
            this.bossBanner.hidden = true;
            this.bossBannerUntil = 0;
        }
        if (visible && !this.bossBannerUntil && this.banners.length) {
            const {heading,text,rarity} = this.banners.shift()!;
            this.showBossBanner(heading,text,rarity,now);
        }

        if (!visible || !state || !zoneId) {
            this.hideBars();
            this.syncBossClasses();
            this.mazeTimer.update(zoneId, false);
            this.dungeonTip.update(zoneId, false, this.mapOverlay.isOpen, () => 0);
            this.story.update(this.net.state, zoneId, false, this.mapOverlay.isOpen, now, () => 0);
            return;
        }

        this.syncPanels();
        this.syncBag(now);
        tickFieldGear(now);

        const player = this.net.state.getPlayer();
        const px = player?.worldX ?? 0;
        const py = player?.worldY ?? 0;

        // Evaluate Boss and Super bar proximity / visibility every frame
        const visibleBars = bars.length > 0
            ? selectVisibleZoneBars(bars, {
                playerX: px,
                playerY: py,
                inBossArena: false,
                entities: this.net.state.entityList,
                superMarkers: this.net.state.superMarkers,
                isBossRelevant: (b) => this.isBossRelevantToPlayer(b, px, py),
            })
            : [];
        for (let i = 0; i < this.barCards.length; i++) {
            const bar = visibleBars[i];
            if (bar) this.barCards[i].render(bar, zoneStakes.find((s) => s.kind === bar.kind), now);
            else this.barCards[i].hide();
        }
        setShown(this.bossBar, visibleBars.length > 0);
        this.syncBossClasses(visibleBars);

        const map = zoneMap(zoneId);
        if (zoneId === "pyramid" && player) {
            pyramidExploration.visitWorld(layoutOf("pyramid"), px, py);
        }
        const cell = player && map.at(px, py);
        // At a slanted edge the tank may stand in a cell that counts as wall: the last place stays
        const area = cell?.area, isShortcut = cell?.tile === "=";
        if (isShortcut) discoverShortcut(zoneId);
        if (zoneId !== this.lastTitleZoneId || (area && (area !== this.lastTitleArea || isShortcut !== this.lastTitleShortcut)) || !this.title.textContent) {
            const zone = t(`mode.${zoneId}` as MessageKey);
            if (area) {
                setText(this.title, t("zone.place", { zone, place: isShortcut ? t("zone.shortcut") : localizeText(area.name ?? BIOMES[area.biome]) }));
                this.lastTitleArea = area;
                this.lastTitleShortcut = isShortcut;
            } else {
                setText(this.title, zone);
                this.lastTitleArea = undefined;
                this.lastTitleShortcut = false;
            }
            this.lastTitleZoneId = zoneId;
        }
        const { areas, boss: arena } = map.map;
        const safe = isShortcut ? "shortcut" : player && map.domeAt(px, py)?.kind === "gate" ? "gate" : undefined;
        const viewportHeight = viewH || (typeof window !== "undefined" ? window.innerHeight : 0);
        const hasNotification = this.net.state.notifications.some((item) => now < item.expiresAt);
        this.mazeTimer.update(zoneId, visible, Date.now(), this.net.mazeShiftCalibration);
        this.dungeonTip.update(zoneId, visible, this.mapOverlay.isOpen, () => this.measureStoryClearance(now), {
            viewportHeight,
            hasNotification,
        });
        this.updatePlaceBanner(zoneId, area, safe, area !== undefined && area === areas[arena.area], now, reducedMotion);
        this.story.update(this.net.state, zoneId, visible, this.mapOverlay.isOpen, now, () => this.measureStoryClearance(now));

        const build = this.build();
        if (state === this.previous && build === this.previousBuild) return;
        this.previous = state;
        this.previousBuild = build;
        this.renderStatPanel(state);
    }
}
