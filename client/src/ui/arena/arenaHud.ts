import { ExpeditionHud } from "../../hud/expedition";
import { PortalTravel } from "../../hud/portalTravel";
import { SpiralHud } from "../../hud/spiral";
import { DeathWaypointPicker, deathRespawnState, homecomingMates } from "../../hud/waypoints";
import {
    closeFieldGear,
    fieldGear,
    fieldLoadout,
    isAtCheckpoint,
    isFieldGearOpen,
    onEditWeapons,
    onFieldGearChange,
    refreshFieldGearLocale,
} from "../../hud/fieldGear";
import type { CoreUnit } from "../../../../shared/src/account";
import { account, adoptUnit, creditPvpReward, refreshAccount, submit } from "../../account";
import { HomePage } from "../home/homePage";
import { closeAllOverlays, isModalOpen, onOverlayChange } from "../overlay";
import { captureOpenPanelState, closePanel, openPanel, openPanelId, refreshPanelLocale, syncPanel, type BookTab, type EtchTab, type ForgeTab, type PanelId } from "../panels";
import { closeProgramEditor, isProgramEditorOpen, openProgramEditor } from "../panels/programEditor";
import { reloadMultiplierForTalents } from "../../program/helpers";
import { closeStarter, openStarter, refreshStarterLocale } from "../panels/starter";
import {
    closeWarpOverlay,
    openWarpForCore,
    openWarpOverlay,
    refreshWarpOverlayLocale,
    setDefaultWarpHangarBridge,
} from "../warp/warpOverlay";
import { BarFill } from "../components/bar";
import { syncReducedMotion } from "../components/alloyFly";
import { rarityTextColor } from "../components/barrelCell";
import { refitAllCellLabels } from "../components/cellLabel";
import { LoadoutRows } from "../components/loadoutRows";
import { setUiRenderContext } from "../components/renderContext";
import { installKeywordPopover } from "../components/keywordText";
import { createRewardPill } from "../components/rewardPill";
import { ECONOMY, RARITIES, xpToNext, type CoreId } from "../../../../shared/src";
import { EXPEDITION, parentZone } from "../../../../shared/src/catalog/expedition";
import { drawDungeonMinimap, pyramidExploration } from "../../hud/dungeonMap";
import { canvasRecoveryCount, trackCanvas } from "../../render/canvasGuard";
import {
    bountyBarState,
    bountyScoreColor,
    bountyTier,
    bountyTierTextColor,
    bountyTierRarities,
    findOwnScoreboardRow,
    formatColosseumScoreBar,
    isColosseum,
    splitBountyToast,
} from "../../hud/colosseum";
import { resolveZoneId } from "../../render/zoneTheme";
import {
    CORE_BY_ID,
    EFFECT_BIT_BY_ID,
    SERVER_NOTIFICATION_IDS,
    TetherKind,
    type LoadoutWeapon,
} from "../../../../shared/src";
import { ActiveLoadoutSync } from "../../hangar/activeLoadout";
import { HangarOverlay, type HangarReturnState } from "../../hangar/hangarOverlay";
import { loadoutToPreviewBuild, type LoadoutStore } from "../../hangar/store";
import { AbilityHud } from "../../hud/abilityHud";
import { DashHud } from "../../hud/dashHud";
import { ProgramHud } from "../../hud/programHud";
import { DamageMeterPanel } from "../../hud/damageMeterPanel";
import { EffectsBar } from "../../hud/effectsBar";
import { RoomChat } from "../../hud/roomChat";
import {
    getSandboxUiFactory,
    onSandboxReady,
    requestSandboxPack,
    retrySandboxPack,
    sandboxPackStatus,
    type SandboxToolbarApi,
    type TuningPanelApi,
} from "../../hud/sandboxPack";
import { SquadInvites } from "../../hud/squadInvites";
import { Vitals } from "../../hud/vitals";
import {
    formatKillerName,
    formatPercent,
    formatValidationError,
    getLocale,
    isZhLocaleReady,
    localizeText,
    onLocaleChange,
    t,
} from "../../i18n";
import type { InputController } from "../../input/controller";
import type { DiepNetClient } from "../../net/client";
import { ArenaFlags, ColorId } from "../../protocol/constants";
import { NOTIFICATION_FADE_MS, isSpiralRoom, type NotificationItem, type WorldState } from "../../protocol/state";
import type { ColorPalette } from "../../render/colors";
import { TankSpriteCache, type TankPreviewSource } from "../../render/geometry";
import type { WorldRenderer } from "../../render/world";
import { el, formatDuration, formatNumber, formatScoreShort, noFocus, setShown, setStyle, setText, shade, toggleClass } from "./dom";
import { ArenaPanels } from "./panels";
import { type Convars, PHRASES_KEY, TOGGLES, formatKeyCode, loadPrefs, savePrefs } from "./settings";
import { TankCanvas } from "./tankCanvas";

type Screen = "lobby" | "game" | "death" | "wait";

/** Screens with the menu button in the corner; on the home page the settings button does its work. */
const MENU_SCREENS: ReadonlySet<Screen | ""> = new Set<Screen>(["lobby", "death"]);
const DEATH_HANDOFF_MS = 500;
const MAX_TOASTS = 6;
const MAX_TOASTS_COMPACT = 3;
const MAX_TOASTS_SHORT = 2;
const REWARD_MS = 4000;
const REWARD_FADE_MS = 250;
/** Gap in CSS pixels that HUD parts keep from an open in-game panel before they are hidden. */
const PANEL_CLEARANCE = 2;

interface BoardRow {
    li: HTMLLIElement;
    fill: BarFill;
    name: HTMLElement;
    after: HTMLElement;
    icon: TankCanvas;
}

interface DeathSummary {
    tick: number;
    tank: TankPreviewSource | null;
    name: string;
    killer: string;
    score: string;
    level: string;
    time: string;
    lost?: WorldState["lostBounty"];
}

/** The standalone page's DOM interface for lobby, in-game HUD, and death screen. */
export class ArenaHud {
    public showScoreboard = true;
    public topRightBottom = 0;
    public perfLeftOffset = 6;
    private topCentreLeft = 0;

    private input: InputController | null = null;
    private readonly prefs = loadPrefs();
    private readonly sprites = new TankSpriteCache();
    private readonly motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    private readonly touchQuery = window.matchMedia("(pointer: coarse)");

    private readonly root: HTMLElement;
    private readonly scrim: HTMLElement;
    private readonly frostVignette: HTMLElement;
    private readonly blindVignette: HTMLElement;
    private readonly blindBanner: HTMLElement;
    private readonly blindTitleEl: HTMLElement;
    private readonly blindSubEl: HTMLElement;
    private readonly lockBanner: HTMLElement;
    private readonly lockTitleEl: HTMLElement;
    private readonly lockSubEl: HTMLElement;
    public readonly home: HomePage;
    private readonly panels: ArenaPanels;
    public readonly hangar: HangarOverlay;

    private readonly player: HTMLElement;
    private readonly abilityHud: AbilityHud;
    private readonly dashHud: DashHud;
    private programHud: ProgramHud | null = null;
    private readonly effectsBar: EffectsBar;
    private readonly sandboxAnchor = document.createComment("sandbox-ui");
    private sandboxToolbar: SandboxToolbarApi | null = null;
    private tuningPanel: TuningPanelApi | null = null;
    private pendingTuningToggle = false;
    private wasSandboxMode = false;
    private readonly damageMeterPanel: DamageMeterPanel;
    private readonly expedition!: ExpeditionHud;
    public readonly spiral!: SpiralHud;
    private readonly invites: SquadInvites;
    private readonly vitals: Vitals;
    public readonly chat!: RoomChat;
    private readonly badges: HTMLElement;
    private readonly combatChip: HTMLElement;
    private readonly scoreBar: HTMLElement;
    private readonly scoreFill = new BarFill(1, "", true);
    private readonly scoreLabel: HTMLElement;
    private readonly bountyBadge: HTMLElement;
    private readonly bountyTip: HTMLElement;
    private readonly levelBar: HTMLElement;
    private readonly levelFill = new BarFill(0, "", true);
    private readonly levelLabel: HTMLElement;
    private lastXpLevel = -1;
    private lastXpCore = "";
    private lastXpCur = -1;
    private lastXpMax = -1;
    private lastXpLocale = "";

    private readonly tr: HTMLElement;
    private readonly mapBox: HTMLElement;
    private readonly mapCtx: CanvasRenderingContext2D;
    private readonly players: HTMLElement;
    private readonly board: HTMLElement;
    private readonly boardHeadEl: HTMLElement;
    private readonly boardList: HTMLOListElement;
    private readonly boardRows: BoardRow[] = [];

    private readonly toasts: HTMLElement;
    private readonly toastEls = new Map<NotificationItem, HTMLElement>();

    private readonly death: HTMLElement;
    private readonly deathCard: HTMLElement;
    private readonly deathBounty: HTMLElement;
    private readonly deathWaypoints: DeathWaypointPicker;
    private chosenCheckpoint?: number;
    private chosenMate?: number;
    private readonly killerLabel: HTMLElement;
    private readonly killer: HTMLElement;
    private readonly deathLabels: HTMLElement[];
    private readonly deathValues: HTMLElement[];
    private readonly deathTank: TankCanvas;
    private readonly deathTankName: HTMLElement;
    private readonly continueBtn: HTMLButtonElement;
    private readonly respawnHereBtn: HTMLButtonElement;
    private readonly deathHint: HTMLElement;
    private readonly deathNextPanel: HTMLElement;
    private readonly deathNextTitleEl: HTMLElement;
    private readonly deathNextStatus: HTMLElement;
    private readonly deathNextList: HTMLElement;
    private readonly deathNextLoadouts: LoadoutRows;
    private deathNextFeedback = "";
    private deathNextTone: "ok" | "bad" | "" = "";

    private readonly wait: HTMLElement;
    private readonly perf: HTMLElement;
    private hudCovered = false;
    private lastCoveredSig = "";
    private lastPerfTextMs = 0;
    private lastPerfCompact = false;
    private lastPerfMode = -1;
    private lastPerfRec = 0;
    private lastPerfH = 0;
    private lastPerfClear = 0;
    private lastPerfLift = 0;
    private lastPerfShrinkAt = 0;
    private lastPerfLayoutKey = "";
    private lastTuningClear = 0;
    private lastTuningMeasureMs = 0;
    private lastMinimapAt = -Infinity;
    private lastMinimapHardKey = "";
    private lastMinimapSoftKey = "";
    private lastTopCentreMask = -1;
    private lastFrostPts = -1;
    private lastFrostFrozen = false;
    private bountyTipPosKey = "";
    private panelDockLocked = false;
    private lockedPanelDockTop = 0;
    private lockedOwnBottom = 0;

    public readonly travel: PortalTravel;
    private screen: Screen | "" = "";
    private menuInteractive = true;
    private unitPx = 18;
    private compact = false;
    private viewW = 0;
    private viewH = 0;
    private deathSince?: number;
    private deathOpen = false;
    private deathSummary: DeathSummary | null = null;
    private displayScore = 0;
    private displayLevel = 0;
    private lastLevel = 0;
    private levelUpUntil = 0;
    private lastBountyTier = 0;
    private bountyPopUntil = 0;
    private bountyTipHovered = false;
    private bountyTipPinned = false;
    private bountyTipTier = 0;
    private bountyTipKey = "";
    private wasAlive = false;
    private wasConnected = false;
    private wasCrossing = false;
    private hasSeenSandboxMode = false;
    private lastOverlayGamemode = "";
    private navGen = 0;
    private lastSpawnAtMs = 0;
    private lastPlayerKey = 0;
    private lastDpr = 1;
    private sawTouch = false;
    private lastMapPointerTouch = false;
    private trAnchorRight = 16;
    private trAnchorTop = 16;
    private lastMorphSlotW = -1;
    private lastMorphSlotH = -1;
    private lastMapTierAttr = "";
    private readonly activeLoadout: ActiveLoadoutSync;
    private adoptedUnit: CoreUnit | null = null;

    public constructor(
        private readonly stage: HTMLElement,
        private readonly canvas: HTMLCanvasElement,
        private readonly net: DiepNetClient,
        private readonly renderer: WorldRenderer,
        private readonly palette: ColorPalette,
        private readonly convars: Convars,
        private readonly loadouts: LoadoutStore,
        private readonly isConsoleOpen: () => boolean = () => false,
    ) {
        document.documentElement.dataset.ui = "arena";
        setUiRenderContext(this.sprites, this.palette);
        this.activeLoadout = new ActiveLoadoutSync(loadouts, net);
        const sourceLink = document.getElementById("source-link");

        this.root = el("div", "", { id: "arena-hud" });
        installKeywordPopover(this.root);
        this.scrim = el("div", "ah-layer ah-scrim");
        this.frostVignette = el("div", "ah-layer ah-frost-vignette", {
            "aria-hidden": "true",
            "data-frost-points": "0",
            "data-frozen": "false",
        });
        this.blindVignette = el("div", "ah-layer ah-blind-vignette", { "aria-hidden": "true" });
        this.blindTitleEl = el("span", "ah-blind-title ol", {}, [t("vision.blinded")]);
        this.blindSubEl = el("span", "ah-blind-sub ol-thin", {}, [t("vision.blindHint")]);
        this.blindBanner = el("div", "ah-layer ah-blind-banner", { role: "status", "aria-live": "polite" }, [
            this.blindTitleEl,
            this.blindSubEl,
        ]);
        this.lockTitleEl = el("span", "ah-lock-title ol", {}, [t("vision.lockWarn")]);
        this.lockSubEl = el("span", "ah-lock-sub ol-thin", {}, [t("vision.lockWarnHint")]);
        this.lockBanner = el("div", "ah-layer ah-lock-banner", { role: "status", "aria-live": "assertive" }, [
            this.lockTitleEl,
            this.lockSubEl,
        ]);

        // Bottom centre: status effects above the score and level bars, the skills at both ends
        this.effectsBar = new EffectsBar();
        this.combatChip = el("span", "ah-badge ah-combat ol", { "data-badge": "combat", hidden: true }, [t("pit.inCombat")]);
        this.scoreLabel = el("span", "ol");
        this.bountyBadge = el("span", "ah-bounty-badge ol", { hidden: true });
        this.scoreBar = el("div", "ah-bar ah-score", {}, [this.scoreFill.root, this.scoreLabel, this.bountyBadge]);
        this.bountyTip = el("div", "ah-bounty-tip", { role: "status", hidden: true });
        noFocus(this.scoreBar);
        this.scoreBar.addEventListener("pointerenter", (e) => {
            if (e.pointerType === "touch" || !this.scoreBar.classList.contains("is-bounty")) return;
            this.bountyTipHovered = true;
            this.syncBountyTip();
        });
        this.scoreBar.addEventListener("pointerleave", (e) => {
            if (e.pointerType === "touch") return;
            this.bountyTipHovered = false;
            this.syncBountyTip();
        });
        this.scoreBar.addEventListener("click", (e) => {
            if (!this.scoreBar.classList.contains("is-bounty")) return;
            e.stopPropagation();
            this.bountyTipPinned = !this.bountyTipPinned;
            this.syncBountyTip();
        });
        document.addEventListener("pointerdown", (e) => {
            if (!this.bountyTipPinned) return;
            if (e.target instanceof Node && this.scoreBar.contains(e.target)) return;
            this.bountyTipPinned = false;
            this.syncBountyTip();
        });
        this.levelLabel = el("span", "ol");
        this.levelBar = el("div", "ah-bar ah-level", {}, [this.levelFill.root, this.levelLabel]);
        this.dashHud = new DashHud((held) => this.input?.setDashButton(held));
        this.abilityHud = new AbilityHud(
            (held) => this.input?.setAbilityButtonHeld(held),
            el("div", "ah-bars", {}, [this.effectsBar.root, this.combatChip, this.scoreBar, this.levelBar]),
            this.dashHud.hudBtn
        );
        this.badges = el("div", "ah-badges");
        this.player = el("div", "ah-layer ah-player", {}, [this.badges, this.abilityHud.root]);
        onSandboxReady(() => {
            if (this.net.state.serverGamemode === "sandbox") {
                this.ensureSandboxUiMounted();
            }
        });

        const applyPrefs = () => {
            document.documentElement.dataset.motion = this.prefs.motion ? "on" : "off";
            document.documentElement.dataset.reduceEffects = this.prefs.reduceEffects ? "on" : "off";
            syncReducedMotion();
            if (this.input) {
                this.input.hideAllyShots = this.prefs.hideAllyShots;
                this.input.setAbilityKey(this.prefs.abilityKey);
                this.input.setDashKey(this.prefs.dashKey);
                this.input.setAutoTurretKey(this.prefs.autoTurretKey);
            }
            this.abilityHud.setKeyLabel(formatKeyCode(this.prefs.abilityKey, "F"));
            this.dashHud.setKeyLabel(formatKeyCode(this.prefs.dashKey, "Shift"));
            this.expedition?.syncButtons();
            this.syncMinimapAction();
            this.syncPhrasesKey();
            this.viewW = 0; // re-scale on the next frame
        };
        this.panels = new ArenaPanels(
            convars,
            this.prefs,
            applyPrefs,
            sourceLink,
            () => {
                this.expedition?.closePanels();
                closePanel();
            },
            () => this.syncCoveredHud(true)
        );
        applyPrefs();

        setDefaultWarpHangarBridge((coreId, tab) => {
            ++this.navGen;
            this.openHangar(undefined, coreId, tab);
        });

        this.home = new HomePage(net, loadouts, renderer, {
            openHangar: () => this.openHangar(),
            openWarp: (banner) => {
                if (this.home.needsStarter) {
                    openStarter();
                    return;
                }
                ++this.navGen;
                closePanel();
                openWarpOverlay({ banner });
            },
            openSettings: () => {
                closePanel();
                this.panels.toggle("settings");
            },
            isSettingsOpen: () => this.panels.isOpen,
            openPanel: (id) => this.openPanel(id),
            isBusy: () => this.isAnyFullscreenOverlayOpen() || this.isConsoleOpen(),
            closeOverlays: () => this.dismissAllOverlays(),
        });
        onOverlayChange(() => this.syncOverlays());
        // Without waiting for the next frame, which can take a while on a slow device
        onFieldGearChange(() => this.syncCoveredHud());

        const jumpFromHangar = (openTarget: (onReturn: () => void) => void) => {
            const hangarSnap = this.hangar.captureReturnState();
            const underlyingPanel = captureOpenPanelState();
            const hadFieldGear = isFieldGearOpen();
            const gen = ++this.navGen;
            this.hangar.closeNow(true);
            if (underlyingPanel) closePanel();
            if (hadFieldGear) closeFieldGear();
            const returnToHangar = () => {
                if (this.navGen !== gen) return;
                if (underlyingPanel) {
                    this.openPanel(underlyingPanel.id, underlyingPanel.tab, undefined, underlyingPanel.state);
                } else if (hadFieldGear && this.screen === "game" && this.net.state.zone) {
                    fieldGear(this.net);
                }
                this.openHangar(undefined, undefined, undefined, Boolean(underlyingPanel || hadFieldGear), hangarSnap);
            };
            openTarget(returnToHangar);
        };

        this.hangar = new HangarOverlay(this.loadouts, this.sprites, this.palette, {
            isConsoleOpen: this.isConsoleOpen,
            isDashKey: (code) => code === this.prefs.dashKey,
            skillKey: () => formatKeyCode(this.prefs.abilityKey),
            isLive: () =>
                Boolean(this.net.state.zone) ||
                (this.screen === "game" && this.net.state.serverGamemode === "sandbox"),
            onLive: (loadout) => {
                const { state } = this.net;
                // Sent after a death as well: the tank then comes back with it
                if (state.zone) fieldLoadout(this.net, loadout.id);
                else if (state.isAlive() && state.serverGamemode === "sandbox") this.net.sendSetLoadout(loadout);
            },
            zone: () => {
                const { zone } = this.net.state;
                return zone ? { loadout: zone.loadout, unit: zone.unit.id, atCheckpoint: isAtCheckpoint(this.net) } : null;
            },
            onUnitChange: () => this.net.refreshGear(),
            onOpenChange: () => this.syncOverlays(),
            onOpenShop: () => jumpFromHangar((onReturn) => this.openPanel("shop", undefined, onReturn)),
            onOpenEtch: (tab) => jumpFromHangar((onReturn) => this.openPanel("etch", tab, onReturn)),
            onOpenWarp: (coreId) =>
                jumpFromHangar((onReturn) => {
                    if (coreId) openWarpForCore(coreId, onReturn);
                    else openWarpOverlay({ onUserClose: onReturn });
                }),
        });

        onEditWeapons(() => this.openHangar(undefined, undefined, undefined, true));

        // Top right
        const mapCanvas = trackCanvas(el("canvas", "", { "aria-hidden": "true" }));
        this.mapCtx = mapCanvas.getContext("2d")!;
        this.mapBox = el("div", "ah-map", {}, [mapCanvas]);
        noFocus(this.mapBox);
        this.mapBox.addEventListener("pointerdown", (e) => {
            this.lastMapPointerTouch = e.pointerType === "touch";
        });
        this.mapBox.addEventListener("pointerenter", (e) => {
            if (e.pointerType === "touch") return;
            if (
                this.screen !== "game" ||
                isSpiralRoom(this.net.state) ||
                this.isAnyFullscreenOverlayOpen() ||
                this.spiral.isModalBlocking ||
                this.panels.isOpen ||
                this.chat.isOpen ||
                this.isConsoleOpen()
            ) {
                return;
            }
            this.expedition.setMinimapHovered(true);
        });
        this.mapBox.addEventListener("pointerleave", (e) => {
            if (e.pointerType === "touch") return;
            this.expedition.setMinimapHovered(false);
        });
        this.mapBox.addEventListener("click", () => {
            if (
                this.screen !== "game" ||
                isSpiralRoom(this.net.state) ||
                !resolveZoneId(this.net.state.serverGamemode) ||
                this.isAnyFullscreenOverlayOpen() ||
                this.spiral.isModalBlocking ||
                this.panels.isOpen ||
                this.chat.isOpen ||
                this.isConsoleOpen()
            ) {
                return;
            }
            this.expedition.onMinimapClick(this.lastMapPointerTouch || this.touchQuery.matches);
        });
        this.players = el("div", "ah-players ol");
        this.boardHeadEl = el("div", "ah-board-head ol", {}, [t("hud.scoreboard")]);
        this.boardList = el("ol");
        this.board = el("section", "ah-board", { "aria-label": t("hud.scoreboard") }, [this.boardHeadEl, this.boardList]);
        this.damageMeterPanel = new DamageMeterPanel(
            this.net,
            () => this.measureTopRight(),
            (collapsed) => {
                if (collapsed) return;
                const w = this.viewW || window.innerWidth;
                const h = this.viewH || window.innerHeight;
                if ((w <= 1560 || h <= 520) && this.tuningPanel?.isOpen) {
                    this.tuningPanel.setOpen(false, false);
                }
                if (w <= 900 || h <= 520) {
                    this.sandboxToolbar?.setCollapsed(true);
                }
            }
        );
        this.chat = new RoomChat(this.net, {
            resetHeld: () => this.input?.resetHeld(),
            playerName: () => this.home.playerName,
            answerSquadInvite: (accept) => this.invites.answerCurrent(accept, true),
        });
        this.syncPhrasesKey();
        this.expedition = new ExpeditionHud(
            this.net,
            () =>
                this.chat.isOpen ||
                this.isConsoleOpen() ||
                this.isAnyFullscreenOverlayOpen() ||
                this.panels.isListeningRebind ||
                (this.spiral.isModalBlocking && !this.expedition?.isMapOpen && !this.expedition?.isPanelOpen),
            (code) => this.isBoundKey(code),
            (id, tab) => this.openPanel(id, tab),
            () => this.prefs.mapKey,
            () => this.measureTopCenterClearance(),
            () => this.spiral.openFromMap(),
            () => this.panels.close(),
            this.prefs.minimapTier,
            (tier) => {
                this.prefs.minimapTier = tier;
                savePrefs(this.prefs);
            }
        );
        this.spiral = new SpiralHud(this.net, {
            playerName: () => this.home.playerName,
            activeLoadoutId: () => this.loadouts.getSelectedId() ?? "",
            previewTank: () => loadoutToPreviewBuild(this.loadouts.getSelectedLoadout() ?? this.loadouts.getSpawnLoadout(), -901),
            closeGamePanels: () => this.dismissAllOverlays(),
            isInputBlocked: () =>
                this.chat.isOpen ||
                this.isConsoleOpen() ||
                this.isTyping() ||
                this.isAnyFullscreenOverlayOpen() ||
                this.panels.isOpen ||
                openPanelId() !== null ||
                this.expedition.isPanelOpen ||
                this.expedition.isMapOpen,
            onModalOpen: () => this.input?.resetHeld(),
        });
        this.invites = new SquadInvites(this.net, this.renderer, (text) => this.expedition.notice(text, 2));
        this.tr = el("div", "ah-tr", {}, [this.mapBox, this.expedition.title, this.expedition.mazeTimer.root, this.spiral.minimapSub, this.players, this.expedition.storyTask, this.expedition.storyTrack, this.board, this.damageMeterPanel.root]);
        this.mapBox.hidden = this.players.hidden = this.board.hidden = true;

        this.toasts = el("div", "ah-toasts", { "aria-live": "polite" });

        // Death
        this.killerLabel = el("div", "ah-killer-label ol");
        this.killer = el("div", "ah-killer ol");
        this.deathValues = [el("dd", "ol"), el("dd", "ol"), el("dd", "ol")];
        this.deathLabels = [
            el("dt", "ol", {}, [t("death.score")]),
            el("dt", "ol", {}, [t("death.level")]),
            el("dt", "ol", {}, [t("death.timeAlive")]),
        ];
        this.deathTank = new TankCanvas(this.sprites);
        this.deathTankName = el("span", "ol");
        const continueBtn = el("button", "ab ab-green ah-continue", { type: "button" }, [t("death.continue")]);
        this.continueBtn = continueBtn;
        noFocus(continueBtn);
        continueBtn.addEventListener("click", () => {
            if (
                this.net.state.isShowingDeathScreen() &&
                this.getRespawnRemainingMs(this.net.state, performance.now()) <= 0
            ) {
                this.continueAfterDeath();
            }
        });
        this.respawnHereBtn = el(
            "button",
            "ab ab-green ah-respawn-here",
            { type: "button", "data-death-action": "respawn-here" },
            [t("death.respawnInPlace")]
        );
        this.respawnHereBtn.hidden = true;
        noFocus(this.respawnHereBtn);
        this.respawnHereBtn.addEventListener("click", () => {
            if (this.net.state.isShowingDeathScreen() && this.net.state.serverGamemode === "sandbox") {
                this.net.sendCommand("ct_respawn", []);
            }
        });
        const deathActions = el("div", "ah-death-actions", {}, [this.respawnHereBtn, continueBtn]);
        this.deathHint = el("div", "ah-hint ah-desk ol", {}, [t("death.enterHint")]);
        this.deathNextTitleEl = el("span", "ah-death-next-title ol", {}, [t("death.nextLoadoutTitle")]);
        this.deathNextStatus = el("span", "ah-death-next-status ol-thin", { role: "status", "aria-live": "polite" });
        this.deathNextList = el("div", "ah-death-next-list", {
            role: "listbox",
            "aria-label": t("death.nextLoadoutTitle"),
        });
        this.deathNextLoadouts = new LoadoutRows(this.deathNextList, this.loadouts, this.sprites, this.palette, -6000,
            (id) => void this.handleDeathSelectLoadout(id));
        this.deathNextPanel = el("section", "adark ah-death-next", { "aria-label": t("death.nextLoadoutTitle") }, [
            el("div", "ah-death-next-head", {}, [
                this.deathNextTitleEl,
                this.deathNextStatus,
            ]),
            this.deathNextList,
        ]);
        this.deathBounty = el("div", "ah-death-bounty ol-thin", { hidden: true });
        this.deathWaypoints = new DeathWaypointPicker(
            (checkpoint) => {
                this.chosenCheckpoint = checkpoint;
                this.chosenMate = undefined;
                const zoneId = resolveZoneId(this.net.state.serverGamemode);
                const zone = this.net.state.zone;
                if (zoneId && zone) {
                    this.deathWaypoints.render(zoneId, { ...zone, checkpoint, mate: undefined }, this.lastDpr, this.net.state.squad?.markers);
                }
                this.net.travel(checkpoint);
            },
            (mateId) => {
                this.chosenMate = mateId;
                this.chosenCheckpoint = undefined;
                const zoneId = resolveZoneId(this.net.state.serverGamemode);
                const zone = this.net.state.zone;
                if (zoneId && zone) {
                    this.deathWaypoints.render(zoneId, { ...zone, mate: mateId }, this.lastDpr, this.net.state.squad?.markers);
                }
                this.net.respawnAtMate(mateId);
            }
        );
        this.deathCard = el("div", "adark ah-death-card", {}, [
            el("dl", "ah-death-stats", {}, this.deathLabels.flatMap((labelEl, i) => [labelEl, this.deathValues[i]])),
            el("div", "ah-death-tank", {}, [this.deathTank.el, this.deathTankName]),
            this.deathBounty,
            this.deathWaypoints.root,
        ]);
        this.death = el("section", "ah-layer ah-death", { "aria-label": t("death.ariaLabel") }, [
            this.killerLabel, this.killer,
            this.deathCard,
            this.deathNextPanel,
            deathActions,
            this.deathHint,
        ]);

        this.loadouts.subscribe(() => {
            if (this.screen === "death") {
                this.renderDeathNextLoadouts();
            } else if (this.screen === "lobby") {
                const selectedRec = this.loadouts.getSelectedRecord();
                if (!selectedRec?.needsAdjustment && this.net.state.lastLoadoutError) {
                    this.net.state.lastLoadoutError = "";
                }
            }
        });

        this.travel = new PortalTravel(this.net, () => this.home.playerName);
        this.wait = el("div", "ah-layer ah-wait ol");

        this.perf = el("div", "ah-perf");
        this.perf.hidden = true;

        this.death.inert = true;
        this.vitals = new Vitals(this.net, this.sprites, {
            onSettings: () => {
                this.expedition.closePanels();
                closePanel();
                this.panels.toggle("settings");
            },
            onLore: () => {
                this.panels.close();
                this.expedition.toggleTopAccountPanel("lore");
            },
            onBook: () => {
                this.panels.close();
                this.expedition.toggleTopAccountPanel("book");
            },
            onShop: () => {
                this.panels.close();
                this.expedition.toggleTopAccountPanel("shop");
                if (openPanelId() === "shop") void this.collectDailyInGame();
            },
            leave: () => {
                if (isSpiralRoom(this.net.state)) {
                    this.spiral.requestLeaveFromVitals();
                    return;
                }
                const leavingZone = resolveZoneId(this.net.state.serverGamemode);
                this.dismissAllOverlays();
                this.expedition.beforeLeaving();
                if (leavingZone && parentZone(leavingZone)) {
                    this.home.noteLeftInsideZone(leavingZone);
                }
                this.home.connect(this.net.homeGamemode);
            },
        });
        this.root.append(this.frostVignette, this.blindVignette, this.blindBanner, this.lockBanner, this.scrim, this.wait, this.tr, this.toasts,
            this.sandboxAnchor, this.player, this.dashHud.touchBtn,
            this.home.root, this.death, this.chat.root,
            this.panels.menu, this.panels.modal, this.vitals.row, this.vitals.root, this.expedition.root,
            this.perf, this.bountyTip, this.expedition.mapOverlay.root, this.invites.root, this.spiral.root, ...this.home.layers, this.travel.root, this.spiral.veil);
        stage.append(this.root);

        window.addEventListener("pointerdown", (e) => {
            if (e.pointerType === "touch") this.sawTouch = true;
            else if (e.pointerType === "mouse") this.sawTouch = false;
        }, { passive: true });
        window.addEventListener("keydown", (e) => {
            this.sawTouch = false;
            if (e.repeat || e.isComposing || e.keyCode === 229) return;
            if (
                e.code === "KeyT" &&
                !e.ctrlKey &&
                !e.metaKey &&
                !e.altKey &&
                this.screen === "game" &&
                this.net.state.serverGamemode === "sandbox" &&
                !this.isBoundKey("KeyT") &&
                !this.isOverlayOpen() &&
                !this.chat.isOpen &&
                !this.isConsoleOpen() &&
                !this.isTyping()
            ) {
                e.preventDefault();
                if (this.ensureSandboxUiMounted()) {
                    this.tuningPanel!.toggle();
                } else {
                    this.pendingTuningToggle = true;
                    if (sandboxPackStatus() === "failed") void retrySandboxPack();
                    else requestSandboxPack();
                }
                return;
            }
            const dashMatch =
                e.code === this.prefs.dashKey ||
                (this.prefs.dashKey === "ShiftLeft" && e.code === "ShiftRight");
            if (
                dashMatch &&
                this.screen === "game" &&
                !this.isOverlayOpen() &&
                !this.chat.isOpen &&
                !this.isConsoleOpen() &&
                !this.isTyping() &&
                this.net.state.dash &&
                this.net.state.dash.charges === 0
            ) {
                this.dashHud.flashEmpty(performance.now());
            }
        });

        if (typeof ResizeObserver !== "undefined") {
            new ResizeObserver(() => {
                this.measureTopRight();
                this.syncCoveredHud(true);
            }).observe(this.tr);
            // Docked panels, and on phones the chat log, start below the health bars, however many mates there are
            const left = new ResizeObserver(() => {
                this.measureVitalsDock(false);
                this.syncCoveredHud(true);
            });
            left.observe(this.vitals.root);
            const top = new ResizeObserver(() => {
                this.spiral.measureTopBar();
                this.measureTopCentre();
                this.syncCoveredHud(true);
            });
            top.observe(this.expedition.bossBar);
            top.observe(this.expedition.bossBanner);
            top.observe(this.expedition.story.strip);
            top.observe(this.expedition.dungeonTip.root);
            top.observe(this.spiral.topBar);
        }
        window.addEventListener("orientationchange", () => {
            this.viewW = 0;
        });
        onLocaleChange(() => this.applyLocale());
    }

    /** Measures vitals top-dock clearance; freezes docked-panel top while a panel stays open (never covering own bar). */
    private measureVitalsDock(force = false): void {
        const { root: vitals } = this.vitals;
        const ownBottom = this.vitals.ownBottom + 8;
        const dockTop = Math.max(ownBottom, vitals.offsetTop + vitals.offsetHeight + 10);
        setStyle(this.root, "--dock-top", `${dockTop}px`);
        if (!this.panelDockLocked || force) {
            this.lockedOwnBottom = ownBottom;
            this.lockedPanelDockTop = dockTop;
            setStyle(this.root, "--own-bottom", `${ownBottom}px`);
            setStyle(this.root, "--panel-dock-top", `${dockTop}px`);
            return;
        }
        if (ownBottom > this.lockedOwnBottom) {
            this.lockedOwnBottom = ownBottom;
            setStyle(this.root, "--own-bottom", `${ownBottom}px`);
        }
        if (ownBottom > this.lockedPanelDockTop) {
            this.lockedPanelDockTop = ownBottom;
            setStyle(this.root, "--panel-dock-top", `${ownBottom}px`);
        }
    }

    /** Layout box of an open panel ignoring transient slide-in CSS transforms, in viewport coordinates. */
    private settledPanelRect(panel: HTMLElement): { left: number; top: number; right: number; bottom: number } {
        const rootRect = this.root.getBoundingClientRect();
        let x = 0;
        let y = 0;
        let cur: HTMLElement | null = panel;
        while (cur && cur !== this.root) {
            x += cur.offsetLeft;
            y += cur.offsetTop;
            if (cur !== panel) {
                x -= cur.scrollLeft;
                y -= cur.scrollTop;
            }
            const next: Element | null = cur.offsetParent;
            cur = next instanceof HTMLElement ? next : null;
        }
        const left = rootRect.left + x;
        const top = rootRect.top + y;
        return { left, top, right: left + panel.offsetWidth, bottom: top + panel.offsetHeight };
    }

    /** Hides every HUD part that an open in-game panel or Spiral modal would cut through or cover. */
    private syncCoveredHud(force = false): void {
        const fullMapOpen = this.expedition.isMapOpen && (this.compact || this.touchQuery.matches || this.viewW <= 760);
        const open =
            (this.screen === "game" && (this.expedition.isPanelOpen || fullMapOpen || this.panels.isOpen || this.hangar.isOpen)) ||
            ((this.screen === "game" || this.screen === "wait") && this.spiral.isModalBlocking);
        if (!open && !this.hudCovered) {
            this.lastCoveredSig = "";
            return;
        }
        const sig = open
            ? `${openPanelId() ?? ""}|${this.expedition.isPanelOpen ? 1 : 0}${fullMapOpen ? 1 : 0}${this.panels.isOpen ? 1 : 0}${this.hangar.isOpen ? 1 : 0}${this.spiral.isModalBlocking ? 1 : 0}|${this.viewW}x${this.viewH}|${this.mapBox.hidden ? 0 : 1}${this.players.hidden ? 0 : 1}${this.board.hidden ? 0 : 1}${this.expedition.bossBar.hidden ? 0 : 1}${this.expedition.bossBanner.hidden ? 0 : 1}${this.expedition.story.strip.hidden ? 0 : 1}${this.spiral.topBar.hidden ? 0 : 1}`
            : "";
        if (!force && open === this.hudCovered && sig === this.lastCoveredSig) return;
        this.lastCoveredSig = sig;
        this.hudCovered = open;
        const panel = open
            ? this.root.querySelector<HTMLElement>(
                  // Not .is-on: the hangar gets that class only after this has run for its opening
                  ".hg-overlay:not(.is-closing) > .hg-shell, .pn-host:not(.is-closing) > .pn, .fg-host:not(.is-closing) > .ap, .zone-stat-panel.is-open, .ah-modal.is-on, .sp-dock.is-on, .sp-overlay:not([hidden]) > .sp-modal"
              )
            : null;
        const cover = panel && panel.offsetWidth > 0 ? this.settledPanelRect(panel) : null;
        const parts = [
            ...this.expedition.parts,
            ...this.chat.parts,
            ...this.vitals.parts,
            this.player,
            ...(this.programHud ? [this.programHud.root] : []),
            this.perf,
            this.mapBox,
            this.expedition.title,
            this.expedition.mazeTimer.root,
            this.spiral.minimapSub,
            this.players,
            this.expedition.storyTask,
            this.expedition.storyTrack,
            this.board,
            this.damageMeterPanel.root,
        ];
        const covered = parts.map((part) => {
            if (!cover) return false;
            const { left, right, top, bottom, width } = part.getBoundingClientRect();
            return (
                width > 0 &&
                left < cover.right + PANEL_CLEARANCE &&
                right > cover.left - PANEL_CLEARANCE &&
                top < cover.bottom + PANEL_CLEARANCE &&
                bottom > cover.top - PANEL_CLEARANCE
            );
        });
        parts.forEach((part, i) => toggleClass(part, "is-covered", covered[i]));
    }

    /** Whether the player has put the active skill, dash, auto turret, or map on this key. */
    private isBoundKey(code: string): boolean {
        return (
            code === this.prefs.abilityKey ||
            code === this.prefs.dashKey ||
            code === this.prefs.autoTurretKey ||
            code === this.prefs.mapKey
        );
    }

    private syncMinimapAction(): void {
        if (!this.mapBox) return;
        const clickable = this.screen === "game" && !isSpiralRoom(this.net.state) && Boolean(resolveZoneId(this.net.state.serverGamemode));
        toggleClass(this.mapBox, "is-zone-clickable", clickable);
        if (clickable) {
            const label = this.touchQuery.matches
                ? t("map.title")
                : `${t("map.title")} [${formatKeyCode(this.prefs.mapKey, "M")}]`;
            this.mapBox.setAttribute("role", "button");
            this.mapBox.setAttribute("aria-label", label);
            this.mapBox.title = label;
        } else {
            this.mapBox.removeAttribute("role");
            this.mapBox.removeAttribute("aria-label");
            this.mapBox.removeAttribute("title");
        }
    }

    /** Lowest visible bottom edge among top-centre elements (toasts, vision banners, top chat on phones) relative to HUD top. */
    private measureTopCenterClearance(): number {
        const hasVision = this.blindBanner.classList.contains("is-on") || this.lockBanner.classList.contains("is-on");
        const hasSpiral = !this.spiral.topBar.hidden || !this.spiral.alertBar.hidden;
        const hasInvite = !this.invites.card.hidden;
        const hasToasts = this.toasts.childElementCount > 0;
        const checkChat = this.viewW <= 600 && this.chat.parts.some((p) => !p.hidden);
        if (!hasVision && !hasSpiral && !hasInvite && !hasToasts && !checkChat) return 0;

        const hudTop = this.root.getBoundingClientRect().top;
        let maxBottom = 0;
        if (hasVision) {
            for (const banner of [this.blindBanner, this.lockBanner]) {
                if (banner.classList.contains("is-on") && banner.offsetHeight > 0) {
                    maxBottom = Math.max(maxBottom, banner.getBoundingClientRect().bottom - hudTop);
                }
            }
        }
        if (hasSpiral) {
            for (const spiralEl of [this.spiral.topBar, this.spiral.alertBar]) {
                if (!spiralEl.hidden && spiralEl.offsetHeight > 0) {
                    maxBottom = Math.max(maxBottom, spiralEl.getBoundingClientRect().bottom - hudTop);
                }
            }
        }
        if (hasInvite && this.invites.card.offsetHeight > 0) {
            maxBottom = Math.max(maxBottom, this.invites.card.getBoundingClientRect().bottom - hudTop);
        }
        if (hasToasts) {
            for (const child of this.toasts.children) {
                if (child instanceof HTMLElement && child.offsetHeight > 0) {
                    maxBottom = Math.max(maxBottom, child.getBoundingClientRect().bottom - hudTop);
                }
            }
        }
        // On portrait phones the chat log stacks near the top, right under the Boss banner
        if (checkChat) {
            for (const part of this.chat.parts) {
                if (part.hidden || part.offsetHeight <= 0) continue;
                const rect = part.getBoundingClientRect();
                if (rect.height > 0 && rect.top - hudTop < this.viewH * 0.45) {
                    maxBottom = Math.max(maxBottom, rect.bottom - hudTop);
                }
            }
        }
        return maxBottom;
    }

    private syncPhrasesKey(): void {
        this.chat?.setPhrasesKey(this.isBoundKey(PHRASES_KEY) ? "" : formatKeyCode(PHRASES_KEY));
    }

    private isAnyFullscreenOverlayOpen(): boolean {
        return this.hangar.isOpen || isModalOpen();
    }

    /** What lies under a full-screen overlay takes no input. */
    private syncOverlays(): void {
        const open = this.isAnyFullscreenOverlayOpen();
        const hasDockedPanel = Boolean(openPanelId()) || this.root.querySelector(".pn-host.is-docked") !== null;
        if (hasDockedPanel !== this.panelDockLocked) {
            if (hasDockedPanel) {
                this.measureVitalsDock(true);
                this.panelDockLocked = true;
            } else {
                this.panelDockLocked = false;
                this.measureVitalsDock(true);
            }
        }
        this.home.root.inert = open || this.screen !== "lobby";
        this.panels.setShown(
            !open && (this.screen === "lobby" || this.screen === "game" || this.screen === "death"),
            this.screen === "lobby" || this.screen === "game",
            this.screen === "death",
            this.screen === "lobby"
        );
        if (open) this.input?.resetHeld();
        this.syncCoveredHud(true);
    }

    public applyLocale(): void {
        setText(this.blindTitleEl, t("vision.blinded"));
        setText(this.blindSubEl, t("vision.blindHint"));
        setText(this.lockTitleEl, t("vision.lockWarn"));
        setText(this.lockSubEl, t("vision.lockWarnHint"));

        this.home.applyLocale();
        this.invites.applyLocale();
        refreshPanelLocale();
        refreshStarterLocale();
        refreshWarpOverlayLocale();
        refreshFieldGearLocale();
        this.expedition.applyLocale();
        this.spiral.applyLocale();
        this.syncMinimapAction();
        this.vitals.applyLocale();
        setText(this.boardHeadEl, t("hud.scoreboard"));
        this.board.setAttribute("aria-label", t("hud.scoreboard"));
        setText(this.combatChip, t("pit.inCombat"));
        this.bountyTipKey = "";
        this.syncBountyTip();
        this.badges.dataset.key = "";

        this.death.setAttribute("aria-label", t("death.ariaLabel"));
        setText(this.deathLabels[0], t("death.score"));
        setText(this.deathLabels[1], t("death.level"));
        setText(this.deathLabels[2], t("death.timeAlive"));
        setText(this.respawnHereBtn, t("death.respawnInPlace"));
        this.deathWaypoints.applyLocale();
        setText(this.deathNextTitleEl, t("death.nextLoadoutTitle"));
        this.deathNextList.setAttribute("aria-label", t("death.nextLoadoutTitle"));
        this.deathNextPanel.setAttribute("aria-label", t("death.nextLoadoutTitle"));
        if (this.deathSummary) {
            setText(this.killerLabel, this.deathSummary.killer ? t("death.killedBy") : t("death.youDied"));
            setText(this.killer, formatKillerName(this.deathSummary.killer));
            this.applyDeathBounty(this.deathSummary.lost);
            this.renderDeathNextLoadouts();
        }

        this.panels.applyLocale();
        this.hangar.applyLocale();
        this.abilityHud.applyLocale();
        this.dashHud.applyLocale();
        this.programHud?.applyLocale();
        this.effectsBar.applyLocale();
        this.sandboxToolbar?.applyLocale();
        this.tuningPanel?.applyLocale();
        this.damageMeterPanel.applyLocale();
        this.chat.applyLocale();
        this.input?.applyLocale();
    }

    private fitSandboxTuning(): void {
        const w = this.viewW || window.innerWidth;
        const h = this.viewH || window.innerHeight;
        if (w <= 1560 || h <= 520) this.damageMeterPanel.setCollapsed(true, false);
        if (w <= 900 || h <= 520) this.sandboxToolbar?.setCollapsed(true);
    }

    private ensureSandboxUiMounted(): boolean {
        if (this.sandboxToolbar && this.tuningPanel) return true;
        const factory = getSandboxUiFactory();
        if (!factory) return false;
        const toolbar = factory.createToolbar(
            this.net,
            this.loadouts,
            () => this.openHangar(),
            (loadout) => this.net.sendSetLoadout(loadout),
            () => this.tuningPanel?.toggle(),
            (collapsed) => {
                if (collapsed) return;
                const w = this.viewW || window.innerWidth;
                const h = this.viewH || window.innerHeight;
                if (w <= 900 || h <= 520) {
                    this.tuningPanel?.setOpen(false, false);
                    this.damageMeterPanel.setCollapsed(true, false);
                }
            }
        );
        const panel = factory.createTuningPanel(this.net, this.loadouts, (open) => {
            this.sandboxToolbar?.setTuningOpen(open);
            toggleClass(this.root, "has-tuning-panel", open);
            if (open) this.fitSandboxTuning();
            this.measureTopRight();
        });
        this.sandboxToolbar = toolbar;
        this.tuningPanel = panel;
        toolbar.applyLocale();
        panel.applyLocale();
        const state = this.net.state;
        const alive = state.isAlive();
        const inSandbox = state.serverGamemode === "sandbox";
        toolbar.update(state, inSandbox && alive);
        panel.update(state, inSandbox && (alive || this.screen === "death"), performance.now());
        this.sandboxAnchor.before(toolbar.root, panel.root);
        if (this.pendingTuningToggle) {
            this.pendingTuningToggle = false;
            if (inSandbox) panel.toggle();
        }
        return true;
    }

    /** Apply saved display options once the console variables exist. URL flags keep priority. */
    public applySavedSettings(): void {
        const params = new URLSearchParams(window.location.search);
        for (const { convar } of TOGGLES) {
            const value = this.prefs.convars[convar];
            if (value === undefined) continue;
            if ((convar === "ren_perf" && params.has("perf")) || (convar === "ren_fps" && (params.has("fps") || params.has("perf")))) continue;
            this.convars.set(convar, value);
        }
    }

    public setInputController(input: InputController): void {
        this.input = input;
        this.input.hideAllyShots = this.prefs.hideAllyShots;
        this.input.setAbilityKey(this.prefs.abilityKey);
        this.input.setDashKey(this.prefs.dashKey);
        this.input.setAutoTurretKey(this.prefs.autoTurretKey);
    }

    public isTyping(): boolean {
        const active = document.activeElement;
        return (
            active instanceof HTMLInputElement ||
            active instanceof HTMLTextAreaElement ||
            active instanceof HTMLSelectElement ||
            Boolean(active instanceof HTMLElement && active.isContentEditable)
        );
    }

    public isOverlayOpen(): boolean {
        return (
            this.isAnyFullscreenOverlayOpen() ||
            (this.screen !== "game" ? this.panels.isOpen : this.panels.isListeningRebind) ||
            this.spiral.isModalBlocking ||
            this.expedition.isTreeCovering ||
            (this.expedition.isMapOpen && (this.compact || this.touchQuery.matches || this.viewW <= 760))
        );
    }

    private async collectDailyInGame(): Promise<void> {
        if (!account?.started || (account.nextCheckIn !== null && Date.now() < account.nextCheckIn)) return;
        try {
            await submit("check-in", {});
        } catch {
            await refreshAccount().catch(() => {});
        }
    }

    /** Bag, crafting, programmable barrels, bestiary or shop: beside the buttons in a zone, in the middle of the home page. */
    private openPanel(
        id: PanelId,
        tab?: BookTab | ForgeTab | EtchTab,
        onUserClose?: () => void,
        restoreState?: unknown
    ): void {
        const live = this.screen === "game";
        if (!onUserClose) ++this.navGen;
        this.panels.close();
        if (live) this.expedition.closeMap();
        openPanel(id, {
            live,
            zone: live ? resolveZoneId(this.net.state.serverGamemode) : null,
            tab,
            onUserClose,
            restoreState,
            playerName: () => this.home.playerName,
            submit: async (action, body) => {
                const result = await submit(action, body);
                if (this.net.state.zone) this.net.refreshGear();
                return result;
            },
            openHangar: (kind, rarity, instanceId) => this.openHangar({ kind, rarity, instanceId }, undefined, undefined, true),
            openProgramEditor: (barrelId) => {
                const sel = this.loadouts.getSelectedLoadout();
                const reloadMultiplier = reloadMultiplierForTalents(sel?.talents);
                const ownedBarrel = account?.etched?.find((b) => b.id === barrelId);
                let tankPreview: import("../panels/programEditor").ProgramTankPreview | undefined;
                if (sel) {
                    const existingIdx = sel.weapons.findIndex((w) => w.instanceId === barrelId);
                    if (existingIdx >= 0) {
                        tankPreview = {
                            coreId: sel.core,
                            weapons: sel.weapons,
                            highlightIndex: existingIdx,
                            palette: this.palette,
                            dpr: this.lastDpr,
                        };
                    } else if (ownedBarrel) {
                        const previewWeapons = [
                            ...sel.weapons.filter((w) => w.mount !== 0),
                            {
                                kind: "etched" as const,
                                rarity: 0 as const,
                                mount: 0,
                                aim: 0,
                                instanceId: barrelId,
                                etched: {
                                    quality: ownedBarrel.quality,
                                    stats: ownedBarrel.stats,
                                    program: ownedBarrel.program,
                                },
                            },
                        ];
                        tankPreview = {
                            coreId: sel.core,
                            weapons: previewWeapons,
                            highlightIndex: previewWeapons.length - 1,
                            palette: this.palette,
                            dpr: this.lastDpr,
                        };
                    }
                }
                openProgramEditor({
                    mode: "owned",
                    barrelId,
                    reloadMultiplier,
                    tankPreview,
                    onSaved: () => {
                        this.loadouts.syncMode(this.loadouts.owned);
                        if (this.net.state.zone) this.net.refreshGear();
                    },
                    onOpenInscribe: () => this.openPanel("etch", "inscribe", onUserClose),
                });
            },
        });
    }

    /** Closes every overlay and clears any pending return-to-origin navigation (death, zone change, sandbox switch, disconnect). */
    private dismissAllOverlays(): void {
        ++this.navGen;
        this.hangar.closeNow(true, true);
        closeProgramEditor();
        closeWarpOverlay();
        closeStarter();
        closePanel();
        closeFieldGear();
        this.expedition.closePanels();
        this.panels.close();
        closeAllOverlays();
    }

    /** `barrel`: the one to look at in the weapon tab. */
    public openHangar(
        barrel?: Pick<LoadoutWeapon, "kind" | "rarity" | "instanceId">,
        focusCore?: CoreId,
        initialTab?: "weapons" | "core" | "stats" | "temper",
        preserveOrigin = false,
        restoreState?: HangarReturnState
    ): void {
        const isToggleRequest = !barrel && !focusCore && !initialTab && !preserveOrigin && !restoreState;
        if (this.hangar.isOpen) {
            if (isToggleRequest && this.hangar.isTopmost()) {
                this.hangar.requestClose();
            }
            return;
        }
        const { zone, serverGamemode } = this.net.state;
        const canOpen =
            this.screen === "lobby" || (this.screen === "game" && !isSpiralRoom(this.net.state) && (serverGamemode === "sandbox" || Boolean(zone)));
        if (!canOpen) return;
        // There is nothing to edit without a core
        if (this.screen === "lobby" && this.home.needsStarter) {
            openStarter();
            return;
        }
        if (!preserveOrigin) {
            ++this.navGen;
            this.expedition.closePanels();
            closePanel();
        }
        this.panels.close();
        this.adoptZoneUnit();
        this.loadouts.syncMode(this.net.currentGamemode !== "sandbox");
        this.hangar.open(this.lastDpr, barrel, focusCore, initialTab, restoreState);
        // Barrels picked up since the last read appear as soon as the answer is there
        if (this.loadouts.owned) refreshAccount().catch(() => {});
    }

    /** The zone's report on the unit in the field is newer than the account read last. */
    private adoptZoneUnit(): void {
        const unit = this.net.state.zone?.unit;
        if (!unit || unit === this.adoptedUnit) return;
        this.adoptedUnit = unit;
        adoptUnit(unit);
    }

    public sandbox(room: string): void {
        if (!account) return;
        this.dismissAllOverlays();
        this.expedition.beforeLeaving();
        if (room === "leave") this.home.connect(this.net.homeGamemode);
        else this.home.connect("sandbox", room);
    }

    private continueAfterDeath(): void {
        if (this.net.currentGamemode === "sandbox") this.home.connect(this.net.homeGamemode);
        else this.net.sendToRespawn();
    }

    public cycleLoadout(delta: -1 | 1): void {
        if (this.screen !== "lobby" || this.hangar.isOpen || openPanelId()) return;
        this.net.state.lastLoadoutError = "";
        void this.loadouts.cycleSelected(delta);
    }

    public get continueReady(): boolean {
        return this.deathOpen;
    }

    public triggerSpawn(name?: string): void {
        this.home.spawn(name);
    }

    public onPointerMove(x: number, y: number): void {
        setStyle(this.canvas, "cursor", this.screen === "game" && this.invites.isOverName(x, y) ? "pointer" : "");
    }

    /** Menu items are DOM elements above the canvas, so a press that reaches the canvas never hits one. */
    public onPointerDown(x: number, y: number, button: number): boolean {
        // The shot goes off as well: in a fight, no name may hold it back
        if (button === 0 && this.screen === "game") this.invites.click(x, y);
        return false;
    }

    private targetAt(x: number, y: number): HTMLElement | null {
        const { left, top } = this.canvas.getBoundingClientRect();
        const hit = document.elementFromPoint(left + x, top + y);
        if (!hit || hit === this.canvas || !this.stage.contains(hit) || hit.closest("[inert]")) return null;
        const target = hit.closest<HTMLElement>("button, a, input");
        return target && !(target as HTMLButtonElement).disabled ? target : null;
    }

    public hasMenuTarget(x: number, y: number): boolean {
        return !!this.targetAt(x, y);
    }

    public selectMenuTarget(x: number, y: number): void {
        const target = this.targetAt(x, y);
        if (target instanceof HTMLInputElement) target.focus({ preventScroll: true });
        else if (target) target.click();
        else if (this.screen === "game") this.invites.click(x, y);
    }

    public onEnterPressed(): void {
        const state = this.net.state;
        if (this.screen === "game" || this.screen === "wait") {
            this.chat.open();
            return;
        }
        if (state.isShowingDeathScreen()) {
            if (this.getRespawnRemainingMs(state, performance.now()) <= 0) {
                this.continueAfterDeath();
            }
        } else if (!state.isAlive() && !state.isWaitingStart()) {
            this.home.press();
        }
    }

    private getRespawnRemainingMs(state: WorldState, now: number): number {
        if (state.zone) return Math.max(0, state.zone.respawn - (now - state.zoneReceived));
        return 0;
    }

    private get reducedMotion(): boolean {
        return this.motionQuery.matches || !this.prefs.motion;
    }

    private measureTopRight(): void {
        const visible = !this.mapBox.hidden || !this.board.hidden || !this.players.hidden;
        this.topRightBottom = visible ? this.tr.offsetTop + this.tr.offsetHeight : 0;
        if (this.programHud) {
            const top = this.tr.offsetHeight > 0 ? this.tr.offsetTop + this.tr.offsetHeight : this.topRightBottom;
            setStyle(this.programHud.root, "--program-top", `${top}px`);
        }
        if (!this.mapBox.hidden && this.mapBox.offsetWidth > 0 && this.mapBox.offsetHeight > 0) {
            const left = this.tr.offsetLeft + this.mapBox.offsetLeft;
            let bottom = this.tr.offsetTop + this.mapBox.offsetTop + this.mapBox.offsetHeight;
            for (const line of [this.expedition.title, this.expedition.mazeTimer.root, this.spiral.minimapSub, this.players, this.expedition.storyTask, this.expedition.storyTrack]) {
                if (!line.hidden && line.offsetHeight > 0) bottom = Math.max(bottom, this.tr.offsetTop + line.offsetTop + line.offsetHeight);
            }
            this.renderer.setLeaderArrowAvoidTopRight(left, bottom);
            const rightClear = Math.max(120, Math.ceil((this.viewW || window.innerWidth) - left + 12));
            setStyle(this.root, "--tr-map-clear", `${rightClear}px`);
            const stackBottom =
                !this.board.hidden && this.board.offsetHeight > 0
                    ? Math.max(bottom, this.tr.offsetTop + this.board.offsetTop + this.board.offsetHeight)
                    : bottom;
            setStyle(this.root, "--map-bottom", `${stackBottom}px`);
        } else {
            this.renderer.setLeaderArrowAvoidTopRight(0, 0);
            setStyle(this.root, "--tr-map-clear", "120px");
            setStyle(this.root, "--map-bottom", `${this.tr.offsetTop + 16}px`);
        }
    }

    /** Where the zone bars begin; the performance line has to end before it, and phone layout stacks below them. */
    private measureTopCentre(): void {
        const bars = [
            this.spiral.topBar,
            this.expedition.bossBar,
            this.expedition.bossBanner,
            this.expedition.story.strip,
            this.expedition.dungeonTip.root,
        ].filter((bar) => !bar.hidden && bar.offsetWidth > 0);
        this.topCentreLeft = Math.min(this.viewW, ...bars.map((bar) => bar.getBoundingClientRect().left));
        setStyle(this.root, "--zone-boss-h", `${!this.expedition.bossBar.hidden ? this.expedition.bossBar.offsetHeight : 0}px`);
        setStyle(this.root, "--zone-banner-h", `${!this.expedition.bossBanner.hidden ? this.expedition.bossBanner.offsetHeight : 0}px`);
    }

    private setScreen(screen: Screen): void {
        if (screen === this.screen) return;
        const prev = this.screen;
        this.screen = screen;
        this.root.dataset.screen = screen;
        if (
            prev !== "" &&
            (screen === "death" || screen === "wait" || prev === "game" || (prev === "lobby" && screen === "game"))
        ) {
            this.dismissAllOverlays();
        }
        toggleClass(this.scrim, "is-on", screen !== "lobby" && MENU_SCREENS.has(screen));
        this.home.setShown(screen === "lobby");
        toggleClass(this.player, "is-on", screen === "game");
        toggleClass(this.wait, "is-on", screen === "wait");
        this.syncOverlays();
    }

    private layout(viewW: number, viewH: number): void {
        if (viewW === this.viewW && viewH === this.viewH) return;
        this.viewW = viewW;
        this.viewH = viewH;
        const base = Math.max(viewW / 1920, viewH / 1080);
        const u = Math.max(this.touchQuery.matches ? .7 : .62, Math.min(1.5, base)) * this.prefs.scale;
        const prevUnitPx = this.unitPx;
        this.unitPx = 18 * u;
        setStyle(this.root, "--u", u.toFixed(4));
        if (Math.abs(this.unitPx - prevUnitPx) > 0.05) refitAllCellLabels();
        this.compact = viewW <= 560 || viewH <= 520;
        if (this.root.hasAttribute("data-compact") !== this.compact) this.root.toggleAttribute("data-compact", this.compact);
        const trStyle = getComputedStyle(this.tr);
        this.trAnchorRight = Math.max(6, Math.round(parseFloat(trStyle.right) || (this.compact ? 8 : 16)));
        this.trAnchorTop = Math.max(6, Math.round(parseFloat(trStyle.top) || (this.compact ? 8 : 16)));
        if (this.tuningPanel?.isOpen) this.fitSandboxTuning();
        this.measureVitalsDock(true);
        this.measureTopRight();
        this.measureTopCentre();
        this.bountyTipPosKey = "";
        this.lastPerfTextMs = 0;
        this.syncCoveredHud(true);
    }

    /** The home page paints the canvas itself. */
    public get isHome(): boolean {
        return this.screen === "lobby";
    }

    private lastCoveredHudTickAt = -Infinity;

    public render(ctx: CanvasRenderingContext2D, state: WorldState, viewW: number, viewH: number, dpr: number,
        now: number, dtSec: number): void {
        const alive = state.isAlive();
        const aliveChanged = alive !== this.wasAlive;
        if (alive && !this.wasAlive) this.lastSpawnAtMs = now;
        const justDied = this.wasAlive && !alive;
        this.wasAlive = alive;
        const connected = this.net.status === "connected" && state.accepted;
        const justDisconnected = this.wasConnected && this.net.status !== "connected";
        if (connected) this.wasConnected = true;
        else if (this.net.status !== "connected") this.wasConnected = false;
        const crossing = Boolean(state.crossing?.active || this.travel.active);
        const justCrossed = crossing && !this.wasCrossing;
        this.wasCrossing = crossing;
        const curMode = state.serverGamemode;
        const zoneChanged = Boolean(this.lastOverlayGamemode && curMode && curMode !== this.lastOverlayGamemode);
        if (curMode) this.lastOverlayGamemode = curMode;
        // The home page connects again and changes zones under its windows
        if (justDied || (this.screen !== "lobby" && (justDisconnected || justCrossed || zoneChanged))) {
            this.dismissAllOverlays();
        }
        const hangarOpen = this.hangar.isOpen;
        const runBgHud = !hangarOpen || aliveChanged || dpr !== this.lastDpr || now - this.lastCoveredHudTickAt >= 250;
        if (runBgHud) this.lastCoveredHudTickAt = now;
        if (!alive || (hangarOpen && runBgHud)) this.adoptZoneUnit();
        this.layout(viewW, viewH);
        const sandbox = this.net.currentGamemode === "sandbox";
        this.loadouts.syncMode(!sandbox);
        if (runBgHud || this.spiral.isTransitioning) {
            this.spiral.update(state, alive, now, {
                viewW,
                viewH,
                dpr,
                compact: this.compact,
                reducedMotion: this.reducedMotion,
            });
        }
        const spiralRoom = isSpiralRoom(state);
        const spiralTransition = this.spiral.isTransitioning;
        const deathScreen = !spiralRoom && state.isShowingDeathScreen();
        const waiting =
            spiralTransition ||
            (spiralRoom && !alive) ||
            state.isWaitingStart() ||
            (sandbox && !alive && !deathScreen);
        const lobby = !alive && !deathScreen && !waiting;
        this.setScreen(alive ? "game" : deathScreen ? "death" : waiting ? "wait" : "lobby");
        if (runBgHud) {
            toggleClass(
                this.root,
                "has-zone-map-full",
                this.expedition.isMapOpen && (this.compact || this.touchQuery.matches || viewW <= 760)
            );
            this.expedition.update(alive, now, dpr, this.reducedMotion, viewH, lobby);
            toggleClass(
                this.root,
                "has-zone-map-full",
                this.expedition.isMapOpen && (this.compact || this.touchQuery.matches || viewW <= 760)
            );
            this.invites.update(alive && !spiralRoom && !this.isAnyFullscreenOverlayOpen(), this.expedition.isTopFree, now, viewW);
            this.vitals.update(alive, now, dpr, this.unitPx);
            const inExp = alive && !spiralRoom && Boolean(resolveZoneId(state.serverGamemode));
            const checkInDue = Boolean(account?.started) && (account!.nextCheckIn === null || Date.now() >= account!.nextCheckIn);
            this.vitals.syncTopButtons(inExp, this.panels.isOpen, openPanelId(), checkInDue, ECONOMY.dailyAlloy);
            setStyle(this.stage, "--console-left", alive ? `${Math.round(this.vitals.rightEdge)}px` : "8px");
            this.activeLoadout.update(alive);
        }
        this.lastDpr = dpr;
        this.hangar.update(dpr);

        state.pruneNotifications(now);

        if (lobby) this.home.update(ctx, viewW, viewH, this.unitPx, dpr, now, this.isAnyFullscreenOverlayOpen(), this.hangar.isOpen || isProgramEditorOpen());
        const freezeDetail = alive ? state.selfEffects.find((e) => e.effectId === "freeze") : undefined;
        const frostPts = freezeDetail ? (freezeDetail.frozen ? 100 : Math.max(0, Math.min(100, freezeDetail.stacks))) : 0;
        const frostFrozen = Boolean(freezeDetail?.frozen);
        if (frostPts !== this.lastFrostPts || frostFrozen !== this.lastFrostFrozen) {
            this.lastFrostPts = frostPts;
            this.lastFrostFrozen = frostFrozen;
            const frostOn = frostPts > 0 || frostFrozen;
            const frostStrength = frostFrozen ? 1 : frostPts > 0 ? 0.18 + 0.54 * (frostPts / 100) : 0;
            toggleClass(this.frostVignette, "is-on", frostOn);
            toggleClass(this.frostVignette, "is-frozen", frostFrozen);
            setStyle(this.frostVignette, "--frost-strength", frostStrength.toFixed(3));
            this.frostVignette.dataset.frostPoints = String(frostPts);
            this.frostVignette.dataset.frozen = frostFrozen ? "true" : "false";
        }

        const blinded = alive && (state.selfEffectMask & EFFECT_BIT_BY_ID.blind) !== 0;
        toggleClass(this.blindVignette, "is-on", blinded);
        toggleClass(this.blindBanner, "is-on", blinded);
        const selfKey = state.camera?.playerKey ?? 0;
        const lockedOnSelf =
            alive &&
            selfKey !== 0 &&
            state.tethers.some((t) => t.kind === TetherKind.PathfinderLock && t.targetKey === selfKey);
        toggleClass(this.lockBanner, "is-on", lockedOnSelf);
        toggleClass(this.lockBanner, "is-below-blind", blinded && lockedOnSelf);
        const isSandbox = state.serverGamemode === "sandbox";
        if (this.hasSeenSandboxMode && isSandbox !== this.wasSandboxMode) {
            this.dismissAllOverlays();
        }
        this.hasSeenSandboxMode = true;
        if (isSandbox) {
            const enteringSandbox = !this.wasSandboxMode;
            if (!this.ensureSandboxUiMounted()) {
                if (enteringSandbox && sandboxPackStatus() === "failed") void retrySandboxPack();
                else requestSandboxPack();
            }
            if (this.sandboxToolbar && this.tuningPanel) {
                this.sandboxToolbar.update(state, alive);
                this.tuningPanel.update(state, alive || deathScreen, now);
            }
        } else {
            this.pendingTuningToggle = false;
            if (this.sandboxToolbar && this.tuningPanel) {
                this.sandboxToolbar.update(state, false);
                this.tuningPanel.update(state, false, now);
            }
        }
        this.wasSandboxMode = isSandbox;
        const chatAllowed =
            this.prefs.chat &&
            !lobby &&
            !this.isAnyFullscreenOverlayOpen();
        this.chat.update(chatAllowed, now, this.touchQuery.matches, lobby);
        this.renderer.config.chatBubbles = !this.chat.root.hidden && this.prefs.chatBubbles;
        this.abilityHud.update(state, alive, now);
        const touchDashAllowed =
            (this.touchQuery.matches || this.sawTouch) &&
            !this.isOverlayOpen() &&
            !this.chat.isOpen &&
            !this.isConsoleOpen() &&
            !this.expedition.isPanelOpen &&
            !this.expedition.isMapOpen;
        this.dashHud.update(state.dash, alive, touchDashAllowed, now);
        if (state.programHud && alive) {
            if (!this.programHud) {
                this.programHud = new ProgramHud(() => this.syncCoveredHud(true));
                const top = this.tr.offsetHeight > 0 ? this.tr.offsetTop + this.tr.offsetHeight : this.topRightBottom;
                setStyle(this.programHud.root, "--program-top", `${top}px`);
                this.player.after(this.programHud.root);
                this.stage.classList.add("has-program-hud");
            }
            this.programHud.update(state.programHud, now);
        } else if (this.programHud) {
            this.programHud.remove();
            this.programHud = null;
            this.stage.classList.remove("has-program-hud");
            this.syncCoveredHud(true);
        }
        this.effectsBar.update(state, alive, now);
        this.updatePlayer(state, alive, dtSec, now);
        this.updateTopRight(state, alive, deathScreen, dpr, now, dtSec);
        this.updateRewards(state);
        this.updateToasts(state, alive, now);
        this.updateDeath(state, deathScreen, now, dpr);
        if (spiralRoom || spiralTransition) {
            setText(this.wait, "");
            toggleClass(this.wait, "is-on", false);
        } else if (waiting && sandbox) {
            setText(this.wait, this.net.statusDetail);
        } else if (waiting && state.arena) {
            const arena = state.arena, secs = Math.max(0, Math.ceil(arena.ticksUntilStart * 0.04));
            setText(this.wait, (arena.arenaFlags & ArenaFlags.gameReadyStart) !== 0
                ? t("wait.startingIn", { secs }) : t("wait.playersNeeded", { count: arena.playersNeeded }));
        }
        this.updatePerf(state, viewW, now);
        syncPanel();
        this.syncCoveredHud(false);
    }

    private hideBountyTip(): void {
        this.bountyTipHovered = false;
        this.bountyTipPinned = false;
        this.bountyTipPosKey = "";
        setShown(this.bountyTip, false);
    }

    private syncBountyTip(): void {
        const open =
            (this.bountyTipHovered || this.bountyTipPinned) &&
            this.screen === "game" &&
            !this.scoreBar.hidden &&
            this.scoreBar.classList.contains("is-bounty") &&
            !this.expedition.isPanelOpen &&
            !this.expedition.isMapOpen &&
            !this.hangar.isOpen;
        setShown(this.bountyTip, open);
        if (!open) return;
        const tier = this.bountyTipTier;
        const key = `${tier}:${getLocale()}`;
        if (this.bountyTipKey !== key) {
            this.bountyTipKey = key;
            const def = tier > 0 ? EXPEDITION.colosseum.tiers[tier - 1] : undefined;
            if (!def) {
                this.bountyTip.replaceChildren(el("div", "ah-bounty-tip-title ol-thin", {}, [t("pit.bountyNone")]));
            } else {
                const parts: (Node | string)[] = [t("pit.bountyDrops", { count: def.count })];
                bountyTierRarities(tier).forEach(({ rarity, share }, idx) => {
                    if (idx > 0) parts.push(t("pit.listSep"));
                    parts.push(
                        el("span", "ah-bounty-rarity", {}, [
                            el("span", "", { style: `color:${rarityTextColor(rarity)}` }, [localizeText(RARITIES[rarity].name)]),
                            ` ${formatPercent(share * 100)}`,
                        ])
                    );
                });
                this.bountyTip.replaceChildren(
                    el("div", "ah-bounty-tip-title ol", {}, [t("pit.bountyTier", { tier })]),
                    el("div", "ah-bounty-tip-body ol-thin", {}, parts)
                );
            }
        }
        const combatOn = this.combatChip.classList.contains("is-on");
        const posKey = `${this.bountyTipKey}|${combatOn ? 1 : 0}|${this.viewW}x${this.viewH}`;
        if (this.bountyTipPosKey === posKey) return;
        this.bountyTipPosKey = posKey;
        const hud = this.root.getBoundingClientRect();
        const anchor = combatOn ? this.combatChip : this.scoreBar;
        const rect = anchor.getBoundingClientRect();
        const tipW = this.bountyTip.offsetWidth;
        const tipH = this.bountyTip.offsetHeight;
        const cx = rect.left + rect.width * 0.5 - hud.left;
        const left = Math.max(8, Math.min(hud.width - tipW - 8, Math.round(cx - tipW * 0.5)));
        const gap = anchor === this.combatChip ? 8 : 10;
        const top = Math.max(8, Math.round(rect.top - hud.top - tipH - gap));
        setStyle(this.bountyTip, "left", `${left}px`);
        setStyle(this.bountyTip, "top", `${top}px`);
    }

    private updatePlayer(state: WorldState, alive: boolean, dtSec: number, now: number): void {
        const cam = state.camera;
        if (!alive || !cam) {
            toggleClass(this.combatChip, "is-on", false);
            this.hideBountyTip();
            return;
        }
        const player = state.getPlayer();
        const playerKey = player?.key ?? 0;
        const unit = state.zone?.unit;
        const zone = state.zone;
        const colosseum = Boolean(zone) && isColosseum(state.serverGamemode);
        if (playerKey !== this.lastPlayerKey) {
            this.lastPlayerKey = playerKey;
            this.lastLevel = unit?.level ?? cam.level;
            this.displayScore = cam.cameraScore;
            this.lastBountyTier = colosseum ? bountyTier(cam.cameraScore) : 0;
            this.bountyPopUntil = 0;
            this.bountyBadge.classList.remove("is-pop");
        }

        const dtMs = Math.min(1000, Math.max(0, dtSec * 1000));
        const smooth = 1 - Math.pow(0.9, dtMs / (1000 / 60));
        const inCombat = Boolean(zone?.closed);
        setShown(this.combatChip, colosseum || inCombat);
        toggleClass(this.combatChip, "is-on", inCombat);

        if (zone) {
            // Expedition bottom-center Level & XP bar: diep-style, clean single bar ("Lv 12 Tick · XP 180/250")
            const unit = zone.unit;
            const maxXp = xpToNext(unit.level);
            const target = Math.max(0, Math.min(1, unit.xp / maxXp));
            const levelDiff = target - this.displayLevel;
            if (Math.abs(levelDiff) > 0.6 || Math.abs(levelDiff) < 1e-4) this.displayLevel = target;
            else {
                this.displayLevel += levelDiff * smooth;
                if (Math.abs(target - this.displayLevel) < 1e-4) this.displayLevel = target;
            }
            this.levelFill.set(this.displayLevel, this.palette.xpBarColor);
            const locKey = `${getLocale()}:${isZhLocaleReady() ? 1 : 0}`;
            if (
                unit.level !== this.lastXpLevel ||
                unit.core !== this.lastXpCore ||
                unit.xp !== this.lastXpCur ||
                maxXp !== this.lastXpMax ||
                locKey !== this.lastXpLocale
            ) {
                this.lastXpLevel = unit.level;
                this.lastXpCore = unit.core;
                this.lastXpCur = unit.xp;
                this.lastXpMax = maxXp;
                this.lastXpLocale = locKey;
                const coreName = CORE_BY_ID[unit.core] ? localizeText(CORE_BY_ID[unit.core].name) : unit.core;
                const xpStr = t("zone.xpDetail", { cur: unit.xp, max: maxXp });
                setText(this.levelLabel, `${t("zone.xpLabel", { level: unit.level, core: coreName })} · ${xpStr}`);
            }

            if (colosseum) {
                this.scoreBar.hidden = false;
                toggleClass(this.scoreBar, "is-bounty", true);
                if (
                    Math.abs(cam.cameraScore - this.displayScore) > 50000 ||
                    cam.cameraScore < this.displayScore ||
                    Math.abs(cam.cameraScore - this.displayScore) < 0.5
                ) {
                    this.displayScore = cam.cameraScore;
                } else {
                    this.displayScore += (cam.cameraScore - this.displayScore) * smooth;
                }
                const shownScore = Math.floor(Math.max(0, this.displayScore));
                const bar = bountyBarState(shownScore);
                this.scoreFill.set(bar.progress, bar.color);
                setText(this.scoreLabel, formatColosseumScoreBar(shownScore, t, formatNumber));
                setShown(this.bountyBadge, bar.tier > 0);
                if (bar.tier > 0) {
                    setText(this.bountyBadge, String(bar.tier));
                    setStyle(this.bountyBadge, "--bc", bar.color);
                    setStyle(this.bountyBadge, "--bd", shade(bar.color));
                    if (bar.tier > this.lastBountyTier && !this.reducedMotion) {
                        this.bountyBadge.classList.remove("is-pop");
                        void this.bountyBadge.offsetWidth;
                        this.bountyBadge.classList.add("is-pop");
                        this.bountyPopUntil = now + 220;
                    }
                }
                if (this.bountyPopUntil && now > this.bountyPopUntil) {
                    this.bountyPopUntil = 0;
                    this.bountyBadge.classList.remove("is-pop");
                }
                this.lastBountyTier = bar.tier;
                this.bountyTipTier = bar.tier;
                this.syncBountyTip();
            } else {
                this.scoreBar.hidden = true;
                toggleClass(this.scoreBar, "is-bounty", false);
                setShown(this.bountyBadge, false);
                this.hideBountyTip();
            }

            if (unit.level > this.lastLevel && !this.reducedMotion) {
                this.levelBar.classList.remove("is-up");
                void this.levelBar.offsetWidth;
                this.levelBar.classList.add("is-up");
                this.levelUpUntil = now + 700;
            } else if (this.levelUpUntil && now > this.levelUpUntil) {
                this.levelUpUntil = 0;
                this.levelBar.classList.remove("is-up");
            }
            this.lastLevel = unit.level;
        } else {
            this.scoreBar.hidden = false;
            toggleClass(this.scoreBar, "is-bounty", false);
            setShown(this.bountyBadge, false);
            this.hideBountyTip();
            this.lastXpLevel = -1;
            const level = unit?.level ?? cam.level;
            const target = unit ? unit.xp / xpToNext(level) : cam.levelbarMax > 0 ? Math.max(0, Math.min(1, cam.levelbarProgress / cam.levelbarMax)) : 1;
            const levelDiff = target - this.displayLevel;
            if (Math.abs(levelDiff) > 0.6 || Math.abs(levelDiff) < 1e-4) this.displayLevel = target;
            else {
                this.displayLevel += levelDiff * smooth;
                if (Math.abs(target - this.displayLevel) < 1e-4) this.displayLevel = target;
            }
            if (Math.abs(cam.cameraScore - this.displayScore) > 50000 || cam.cameraScore < this.displayScore || Math.abs(cam.cameraScore - this.displayScore) < 0.05) {
                this.displayScore = cam.cameraScore;
            } else {
                this.displayScore += (cam.cameraScore - this.displayScore) * smooth;
                if (Math.abs(cam.cameraScore - this.displayScore) < 0.05) this.displayScore = cam.cameraScore;
            }

            this.levelFill.set(this.displayLevel, this.palette.xpBarColor);
            setText(this.levelLabel, t("hud.levelTank", { level, tank: this.net.getTankDisplayName(cam.tank, cam.tankOverride) }));
            setText(this.scoreLabel, t("hud.score", { score: formatNumber(Math.round(this.displayScore)) }));
            this.scoreFill.set(1, this.palette.scoreBarColor);

            if (level > this.lastLevel && !this.reducedMotion) {
                this.levelBar.classList.remove("is-up");
                void this.levelBar.offsetWidth;
                this.levelBar.classList.add("is-up");
                this.levelUpUntil = now + 700;
            } else if (this.levelUpUntil && now > this.levelUpUntil) {
                this.levelUpUntil = 0;
                this.levelBar.classList.remove("is-up");
            }
            this.lastLevel = level;
        }

        const fire = !!this.input?.autoFire, spin = !!this.input?.autoSpin;
        const turretOff = !!this.input?.autoTurretOff;
        const turretKey = formatKeyCode(this.prefs.autoTurretKey, "R");
        const optical = (state.selfEffectMask & EFFECT_BIT_BY_ID.invisibility) !== 0;
        const stealth = !optical && (state.selfEffectMask & EFFECT_BIT_BY_ID.stealth) !== 0;
        const key = `${+fire}${+spin}${+turretOff}:${turretOff ? turretKey : ""}:${+optical}${+stealth}`;
        if (this.badges.dataset.key !== key) {
            this.badges.dataset.key = key;
            const nodes: HTMLElement[] = [];
            if (optical) {
                nodes.push(el("span", "ah-badge ol", { "data-badge": "optical-stealth" }, [t("vision.opticalStealthed")]));
            }
            if (stealth) {
                nodes.push(el("span", "ah-badge ol", { "data-badge": "stealth" }, [t("vision.stealthed")]));
            }
            if (turretOff) {
                nodes.push(
                    el(
                        "span",
                        "ah-badge ah-badge-turret-off ol",
                        { "data-badge": "auto-turret-off" },
                        [t("hud.autoTurretOff", { key: turretKey })]
                    )
                );
            }
            if (fire) {
                nodes.push(el("span", "ah-badge ol", { "data-badge": "auto-fire" }, [t("hud.autoFireOn")]));
            }
            if (spin) {
                nodes.push(el("span", "ah-badge ol", { "data-badge": "auto-spin" }, [t("hud.autoSpinOn")]));
            }
            this.badges.replaceChildren(...nodes);
        }
    }

    private updateTopRight(state: WorldState, alive: boolean, deathScreen: boolean, dpr: number, now: number, dtSec: number): void {
        const arena = state.arena;
        const config = this.renderer.config;
        const spiralRoom = isSpiralRoom(state);
        const zoneId = !spiralRoom ? resolveZoneId(state.serverGamemode) : null;
        const threeTier = this.expedition.isThreeTierActive;
        const fullScreenLarge = this.compact || this.touchQuery.matches || this.viewW <= 760;
        const mapOn = config.showMinimap && !!arena;
        const cornerAria = this.touchQuery.matches
            ? t("map.title")
            : `${t("map.title")} [${formatKeyCode(this.prefs.mapKey, "M")}]`;
        const legacySize = Math.round((this.compact ? 5.5 : 9.4) * this.unitPx);
        const showMorphMap =
            mapOn &&
            alive &&
            !spiralRoom &&
            Boolean(zoneId) &&
            !this.isAnyFullscreenOverlayOpen();

        const slot = this.expedition.mapOverlay.stepAndRender(state, dpr, dtSec, {
            threeTierActive: threeTier,
            targetTier: threeTier ? this.expedition.effectiveMapTier : this.expedition.isMapOpen ? "large" : "small",
            fullScreenLarge,
            viewW: this.viewW || window.innerWidth,
            viewH: this.viewH || window.innerHeight,
            unitPx: this.unitPx,
            compact: this.compact,
            isTouch: this.touchQuery.matches || this.sawTouch,
            cornerRight: this.trAnchorRight,
            cornerTop: this.trAnchorTop,
            legacyCornerSize: legacySize,
            placeCaption: this.expedition.title.textContent || "",
            cornerAriaLabel: cornerAria,
            showMap: showMorphMap,
            reducedMotion: this.reducedMotion,
        });

        const nextTierAttr = threeTier ? this.expedition.effectiveMapTier : "";
        let changed = false;
        if (nextTierAttr !== this.lastMapTierAttr) {
            this.lastMapTierAttr = nextTierAttr;
            if (nextTierAttr) this.root.dataset.mapTier = nextTierAttr;
            else delete this.root.dataset.mapTier;
            changed = true;
        }

        // In three-tier mode the unified morphing map owns the corner box and its centered caption;
        // .ah-map acts purely as a transparent spacer in .ah-tr so adjacent HUD yields smoothly every frame.
        const playerCount = state.globalPlayerCount;
        const rows =
            this.showScoreboard && arena && (arena.arenaFlags & ArenaFlags.hiddenScores) === 0
                ? Math.min(10, arena.scoreboardAmount)
                : 0;
        const showPlayers = mapOn && playerCount > 0 && !this.screen.startsWith("lobby");
        if (this.players.hidden === showPlayers) { this.players.hidden = !showPlayers; changed = true; }
        if (this.board.hidden === rows > 0) { this.board.hidden = rows <= 0; changed = true; }
        if (showPlayers) setText(this.players, playerCount === 1 ? t("hud.playerCountOne") : t("hud.playerCount", { count: playerCount }));

        if (slot.ownsCorner) {
            if (!this.expedition.title.hidden) {
                this.expedition.title.hidden = true;
                changed = true;
            }
            toggleClass(this.mapBox, "is-morph-slot", true);
            toggleClass(this.mapBox, "is-zone-map", false);
            const hideSlot = slot.slotWidth <= 0 || slot.slotHeight <= 0;
            if (this.mapBox.hidden !== hideSlot) {
                this.mapBox.hidden = hideSlot;
                changed = true;
            }
            if (!hideSlot && (slot.slotWidth !== this.lastMorphSlotW || slot.slotHeight !== this.lastMorphSlotH)) {
                this.lastMorphSlotW = slot.slotWidth;
                this.lastMorphSlotH = slot.slotHeight;
                setStyle(this.mapBox, "width", `${slot.slotWidth}px`);
                setStyle(this.mapBox, "height", `${slot.slotHeight}px`);
                changed = true;
            }
            if (this.mapCtx.canvas.width !== 0 || this.mapCtx.canvas.height !== 0) {
                this.mapCtx.canvas.width = 0;
                this.mapCtx.canvas.height = 0;
            }
            this.lastMinimapHardKey = "";
            this.lastMinimapSoftKey = "";
        } else {
            if (this.mapBox.classList.contains("is-morph-slot")) {
                toggleClass(this.mapBox, "is-morph-slot", false);
                setStyle(this.mapBox, "width", "");
                setStyle(this.mapBox, "height", "");
                this.lastMorphSlotW = -1;
                this.lastMorphSlotH = -1;
                changed = true;
            }
            const showLegacyTitle = alive && !spiralRoom && Boolean(zoneId) && !slot.isLargeOrMorphing;
            if (this.expedition.title.hidden === showLegacyTitle) {
                this.expedition.title.hidden = !showLegacyTitle;
                changed = true;
            }
            const box = mapOn && !slot.isLargeOrMorphing && (alive || deathScreen || spiralRoom || config.minimapViewport);
            if (this.mapBox.hidden === box) { this.mapBox.hidden = !box; changed = true; }
            const isZoneMap = Boolean(zoneId);
            const square = isZoneMap && arena !== null && arena.rightX - arena.leftX === arena.bottomY - arena.topY;
            toggleClass(this.mapBox, "is-zone-map", isZoneMap && !square);
            this.syncMinimapAction();
            if (box) {
                const isDungeon = Boolean(zoneId && parentZone(zoneId));
                let mapMode = 3;
                let mapW = 0;
                let mapH = 0;
                if (isDungeon) {
                    mapMode = 1;
                    mapW = mapH = Math.round((this.compact ? 5.5 : 9.4) * this.unitPx);
                } else if (isZoneMap && !square) {
                    mapMode = 2;
                    mapW = Math.round((this.compact ? 9.2 : 13.4) * this.unitPx);
                    mapH = Math.round(mapW * 0.42);
                } else {
                    mapMode = 3;
                    mapW = mapH = Math.round((this.compact ? (isZoneMap ? 5.5 : 7) : 9.4) * this.unitPx);
                }
                const blinded = (state.selfEffectMask & EFFECT_BIT_BY_ID.blind) !== 0 ? 1 : 0;
                const rec = canvasRecoveryCount();
                const hardKey = `${mapMode}:${state.serverGamemode}:${mapW}x${mapH}:${dpr}:${blinded}:${rec}:${this.palette.version}:${getLocale()}:${isZhLocaleReady() ? 1 : 0}`;
                const hardChanged = hardKey !== this.lastMinimapHardKey;
                if (hardChanged || now - this.lastMinimapAt >= 40) {
                    const player = state.getPlayer();
                    const aw = arena ? Math.max(1, arena.rightX - arena.leftX) : 1;
                    const ah = arena ? Math.max(1, arena.bottomY - arena.topY) : 1;
                    const qx = player && arena ? Math.round(((player.worldX - arena.leftX) / aw) * mapW * 4) : -1;
                    const qy = player && arena ? Math.round(((player.worldY - arena.topY) / ah) * mapH * 4) : -1;
                    const qa = player ? Math.round(player.worldAngle * 45) : 0;
                    const vpKey = config.minimapViewport && arena
                        ? `${Math.round(((this.renderer.camX - arena.leftX) / aw) * mapW * 2)},${Math.round(((this.renderer.camY - arena.topY) / ah) * mapH * 2)},${Math.round(this.renderer.scale * 1000)}`
                        : "";
                    const mates = state.squad?.markers;
                    let mateKey = "";
                    if (mates && mates.length > 0) {
                        for (let i = 0; i < mates.length; i++) {
                            const m = mates[i];
                            mateKey += `${m.id}:${Math.round(m.x * 0.1)},${Math.round(m.y * 0.1)},${m.beacon?.ready ?? -1};`;
                        }
                    }
                    const dynTick = !isZoneMap && !spiralRoom ? state.tick : 0;
                    const pyrRev = zoneId === "pyramid" ? pyramidExploration.revision : 0;
                    const softKey = `${qx},${qy},${qa}|${vpKey}|${state.zone?.checkpoint ?? -1}:${state.zone?.open?.length ?? 0}|${state.story?.steps ?? 0}:${state.superMarkers.size}|${mateKey}|${dynTick}|${state.eyeVersion}|${pyrRev}`;
                    if (hardChanged || softKey !== this.lastMinimapSoftKey || spiralRoom) {
                        this.lastMinimapHardKey = hardKey;
                        this.lastMinimapSoftKey = softKey;
                        this.lastMinimapAt = now;
                        if (isDungeon && zoneId) {
                            drawDungeonMinimap(this.mapCtx, state, zoneId, mapW, dpr);
                        } else if (mapMode === 2) {
                            this.renderer.drawMinimapView(this.mapCtx, state, mapW, dpr, this.palette.background, mapH);
                        } else {
                            this.renderer.drawMinimapView(this.mapCtx, state, mapW, dpr, this.palette.background);
                        }
                        if (hardChanged) changed = true;
                    } else {
                        this.lastMinimapAt = now;
                    }
                }
            } else {
                this.lastMinimapHardKey = "";
                this.lastMinimapSoftKey = "";
            }
        }

        if (rows > 0 && arena) {
            while (this.boardRows.length < rows) {
                const fill = new BarFill(), icon = new TankCanvas(this.sprites);
                const name = el("b", "ah-board-name"), after = el("b");
                const li = el("li", "", {}, [fill.root, el("span", "ol", {}, [name, after]), icon.el]);
                this.boardList.append(li);
                this.boardRows.push({ li, fill, name, after, icon });
                changed = true;
            }
            const max = arena.scoreboardScores[0];
            const colosseum = isColosseum(state.serverGamemode);
            const selfPlayer = alive ? state.getPlayer() : null;
            const ownRow = colosseum && selfPlayer && state.camera
                ? findOwnScoreboardRow(
                    arena.scoreboardNames,
                    arena.scoreboardTanks,
                    arena.scoreboardScores,
                    rows,
                    selfPlayer.name,
                    state.camera.tank,
                    state.camera.cameraScore
                )
                : -1;
            const iconSize = Math.round(1.65 * (this.compact ? .86 : 1) * this.unitPx);
            for (let i = 0; i < this.boardRows.length; i++) {
                const row = this.boardRows[i];
                if (row.li.hidden === i < rows) { row.li.hidden = i >= rows; changed = true; }
                if (i >= rows) continue;
                const score = arena.scoreboardScores[i];
                const name = arena.scoreboardNames[i] || "";
                const suffix = arena.scoreboardSuffixes[i] || "";
                const ratio = max > 0 ? Math.max(0, Math.min(1, score / max)) : 1;
                const sbColor = arena.scoreboardColors[i];
                const fillHex = colosseum ? bountyScoreColor(score) : this.palette.get(sbColor).fill;
                setStyle(row.li, "--c", fillHex);
                toggleClass(row.li, "is-self", colosseum && i === ownRow);
                row.fill.set(ratio);
                const displayName = `${name || t("hud.unnamed")}${suffix ? " " + suffix : ""}`;
                setText(row.name, displayName);
                setText(row.after, ` - ${formatScoreShort(score)}`);
                const bodyColor =
                    sbColor === ColorId.TeamBlue ||
                    sbColor === ColorId.TeamRed ||
                    sbColor === ColorId.TeamPurple ||
                    sbColor === ColorId.TeamGreen
                        ? sbColor
                        : ColorId.Tank;
                row.icon.draw(
                    this.net.getTankPreview(arena.scoreboardTanks[i]),
                    this.palette,
                    iconSize,
                    dpr,
                    .13 * this.unitPx / 18,
                    Math.PI,
                    .5,
                    true,
                    iconSize,
                    bodyColor
                );
            }
        }
        if (this.damageMeterPanel.update(state, alive, now)) {
            changed = true;
        }
        if (changed) this.measureTopRight();
    }

    private updateRewards(state: WorldState): void {
        for (const reward of state.pvpRewards.splice(0)) {
            creditPvpReward(reward);
            const pill = createRewardPill(reward);
            this.toasts.append(pill);
            window.setTimeout(() => pill.classList.add("is-fading"), REWARD_MS - REWARD_FADE_MS);
            window.setTimeout(() => pill.remove(), REWARD_MS);
        }
    }

    private updateToasts(state: WorldState, alive: boolean, now: number): void {
        const reduced = this.reducedMotion;
        let shown = 0;
        const live = new Set<NotificationItem>();
        for (const item of state.notifications) {
            if (
                !alive &&
                item.id !== SERVER_NOTIFICATION_IDS.MAZE_SHIFT &&
                item.id !== SERVER_NOTIFICATION_IDS.INSIDE_ONLY &&
                item.id !== SERVER_NOTIFICATION_IDS.GIVE_RESULT &&
                item.id !== SERVER_NOTIFICATION_IDS.COMMAND_ERROR &&
                (this.chat.root.hidden || (item.id !== SERVER_NOTIFICATION_IDS.CHAT_RATE_LIMIT &&
                    item.id !== SERVER_NOTIFICATION_IDS.CHAT_MUTED && item.id !== SERVER_NOTIFICATION_IDS.CHAT_MUTE_RESULT))
            ) continue;
            const maxToasts = this.viewH <= 600 ? MAX_TOASTS_SHORT : this.compact ? MAX_TOASTS_COMPACT : MAX_TOASTS;
            if (shown >= maxToasts) break;
            const fade = Math.max(0, Math.min(1, (now - item.createdAt) / NOTIFICATION_FADE_MS, (item.expiresAt - now) / NOTIFICATION_FADE_MS));
            if (fade <= 0) continue;
            live.add(item);
            let node = this.toastEls.get(item);
            if (!node) {
                const split = item.id === SERVER_NOTIFICATION_IDS.BOUNTY ? splitBountyToast(item.text, t("notify.bounty")) : null;
                const content: (Node | string)[] = split
                    ? [split.before, el("span", "", { style: `color:${bountyTierTextColor(split.tier)}` }, [split.tierText]), split.after]
                    : [item.text];
                node = el("div", "ah-toast ol", {}, content);
                const c = item.color >>> 0;
                if (c === 0) {
                    setStyle(node, "--c", "rgba(34, 41, 50, .92)");
                    setStyle(node, "--d", "#1c222a");
                } else {
                    const r = (c >> 16) & 255;
                    const g = (c >> 8) & 255;
                    const b = c & 255;
                    setStyle(node, "--c", `rgba(${r},${g},${b},.86)`);
                    setStyle(node, "--d", `rgb(${Math.round(r * 0.72)},${Math.round(g * 0.72)},${Math.round(b * 0.72)})`);
                }
                this.toastEls.set(item, node);
            }
            if (this.toasts.children[shown] !== node) this.toasts.insertBefore(node, this.toasts.children[shown] ?? null);
            shown++;
            const alpha = fade * fade * (3 - 2 * fade);
            setStyle(node, "opacity", alpha >= 1 ? "1" : alpha.toFixed(3));
            setStyle(node, "transform", reduced || alpha >= 1 ? "none" : `translateY(${((alpha - 1) * .6).toFixed(3)}em) scale(${(.85 + .15 * alpha).toFixed(3)})`);
        }
        for (const [item, node] of this.toastEls) {
            if (live.has(item)) continue;
            node.remove();
            this.toastEls.delete(item);
        }
    }

    private renderDeathNextLoadouts(): void {
        this.deathNextLoadouts.render(this.lastDpr);
    }

    private async selectNextLoadout(id: string): Promise<{ ok: boolean; message: string }> {
        const rec = this.loadouts.getRecordById(id);
        if (!rec) return { ok: false, message: "" };
        if (rec.needsAdjustment) {
            this.net.state.lastLoadoutError = "";
            return { ok: false, message: t("death.nextLoadoutInvalidHint", { name: rec.loadout.name }) };
        }
        const res = await this.loadouts.selectById(id);
        if (!res.ok) {
            return { ok: false, message: formatValidationError(res.error) };
        }
        this.net.sendSetLoadout(this.loadouts.owned ? id : res.loadout);
        return { ok: true, message: t("death.nextLoadoutSelected", { name: res.loadout.name }) };
    }

    private async handleDeathSelectLoadout(id: string): Promise<void> {
        const res = await this.selectNextLoadout(id);
        if (!res.message) return;
        this.deathNextFeedback = res.message;
        this.deathNextTone = res.ok ? "ok" : "bad";
        if (res.ok) this.renderDeathNextLoadouts();
        this.syncDeathNextStatus(this.net.state);
    }

    private syncDeathNextStatus(state: WorldState): void {
        const text = state.lastLoadoutError || this.deathNextFeedback;
        const tone = state.lastLoadoutError ? "bad" : this.deathNextTone;
        setText(this.deathNextStatus, text);
        if (this.deathNextStatus.dataset.tone !== tone) this.deathNextStatus.dataset.tone = tone;
    }

    private currentLostBounty(state: WorldState): WorldState["lostBounty"] {
        const lost = state.lostBounty;
        if (!lost || !isColosseum(state.serverGamemode) || this.deathSince === undefined) return undefined;
        if (lost.receivedAtMs < this.lastSpawnAtMs) return undefined;
        if (this.deathSince - lost.receivedAtMs > 5000) return undefined;
        return lost;
    }

    private applyDeathBounty(lost: WorldState["lostBounty"]): void {
        setShown(this.deathBounty, Boolean(lost));
        toggleClass(this.deathCard, "has-bounty", Boolean(lost));
        if (!lost) return;
        setText(this.deathValues[0], formatNumber(lost.score));
        setText(
            this.deathBounty,
            lost.count > 0
                ? t("death.bountyLost", { tier: lost.tier, count: lost.count })
                : t("death.bountyNone")
        );
    }

    private updateDeath(state: WorldState, deathScreen: boolean, now: number, dpr: number): void {
        const cam = state.camera;
        if (!deathScreen || !cam) {
            this.deathSince = undefined;
            this.deathSummary = null;
            this.chosenCheckpoint = undefined;
            this.chosenMate = undefined;
            this.deathNextFeedback = "";
            this.deathNextTone = "";
            setShown(this.deathBounty, false);
            this.deathWaypoints.hide();
            toggleClass(this.death, "has-waypoints", false);
            toggleClass(this.death, "has-beacon-mates", false);
            toggleClass(this.deathCard, "has-bounty", false);
            toggleClass(this.deathCard, "has-waypoints", false);
            toggleClass(this.deathCard, "has-beacon-mates", false);
            if (this.deathOpen) {
                this.deathOpen = false;
                toggleClass(this.death, "is-on", false);
                this.death.inert = true;
            }
            return;
        }
        this.deathSince ??= now;
        const lost = this.currentLostBounty(state);
        const tank = this.net.getTankPreview(cam.tank);
        if (this.deathSummary?.tick !== cam.deathTick || (this.deathSummary.tank === null && tank !== null)) {
            if (this.deathSummary?.tick !== cam.deathTick) {
                this.chosenCheckpoint = undefined;
                this.chosenMate = undefined;
            }
            const s = this.deathSummary = {
                tick: cam.deathTick,
                tank,
                name: this.net.getTankDisplayName(cam.tank, cam.tankOverride),
                killer: cam.killedBy,
                score: formatNumber(lost ? lost.score : cam.cameraScore),
                level: String(state.zone?.unit?.level ?? cam.level),
                time: formatDuration(cam.deathTick - cam.spawnTick),
                lost,
            };
            this.deathNextFeedback = "";
            this.deathNextTone = "";
            setText(this.killerLabel, s.killer ? t("death.killedBy") : t("death.youDied"));
            setText(this.killer, formatKillerName(s.killer));
            setShown(this.killer, !!s.killer);
            setText(this.deathValues[0], s.score);
            setText(this.deathValues[1], s.level);
            setText(this.deathValues[2], s.time);
            setText(this.deathTankName, s.name);
            this.applyDeathBounty(lost);
            this.deathTank.draw(
                s.tank,
                this.palette,
                Math.round(7.5 * this.unitPx),
                dpr,
                .7 * this.unitPx / 18,
                -Math.PI / 4,
                .5,
                true,
                undefined,
                ColorId.Tank
            );
            this.renderDeathNextLoadouts();
        } else if (this.deathSummary && this.deathSummary.lost !== lost) {
            this.deathSummary.lost = lost;
            this.deathSummary.score = formatNumber(lost ? lost.score : cam.cameraScore);
            setText(this.deathValues[0], this.deathSummary.score);
            this.applyDeathBounty(lost);
        }
        this.syncDeathNextStatus(state);
        const zoneId = resolveZoneId(state.serverGamemode);
        const markers = state.squad?.markers;
        if (this.chosenMate !== undefined && !markers?.some((m) => m.id === this.chosenMate && m.beacon?.ready === 0)) {
            this.chosenMate = undefined;
        }
        const respawn = deathRespawnState(state.zone, zoneId, this.chosenCheckpoint, markers, this.chosenMate);
        const hasBeaconMates = respawn.showMap && homecomingMates(markers).length > 0;
        toggleClass(this.death, "has-waypoints", respawn.showMap);
        toggleClass(this.death, "has-beacon-mates", hasBeaconMates);
        toggleClass(this.deathCard, "has-waypoints", respawn.showMap);
        toggleClass(this.deathCard, "has-beacon-mates", hasBeaconMates);
        if (respawn.showMap && zoneId && state.zone) {
            this.deathWaypoints.render(
                zoneId,
                { ...state.zone, checkpoint: respawn.checkpoint, mate: respawn.mate },
                dpr,
                markers
            );
        } else {
            this.deathWaypoints.hide();
        }
        const respawnRemainMs = this.getRespawnRemainingMs(state, now);
        const showRespawnHere =
            state.serverGamemode === "sandbox" && respawnRemainMs <= 0 && state.sandboxState.hasDeathPos;
        this.respawnHereBtn.hidden = !showRespawnHere;
        if (respawnRemainMs > 0) {
            const secs = Math.max(1, Math.ceil(respawnRemainMs / 1000));
            this.continueBtn.disabled = true;
            this.continueBtn.dataset.respawnSecs = String(secs);
            setText(this.continueBtn, t("death.respawnWait", { secs }));
            setText(this.deathHint, t("death.respawnHint"));
        } else {
            this.continueBtn.disabled = false;
            delete this.continueBtn.dataset.respawnSecs;
            setText(this.continueBtn, t(respawn.buttonKey));
            setText(this.deathHint, t(respawn.showMap ? "death.enterRespawnHint" : "death.enterHint"));
        }
        if (!this.deathOpen && now - this.deathSince >= DEATH_HANDOFF_MS) {
            this.deathOpen = true;
            toggleClass(this.death, "is-on", true);
            this.death.inert = false;
        }
    }

    private updatePerf(state: WorldState, viewW: number, now: number): void {
        const tuningOpen = Boolean(this.tuningPanel?.isOpen) && this.screen === "game";
        if (tuningOpen) {
            if (this.lastTuningClear === 0 || now - this.lastTuningMeasureMs >= 250) {
                this.lastTuningMeasureMs = now;
                const hudRect = this.root.getBoundingClientRect();
                const playerRect = this.player.getBoundingClientRect();
                const clear = playerRect.height > 0 ? Math.max(0, Math.ceil(hudRect.bottom - playerRect.top) + 6) : 0;
                if (clear !== this.lastTuningClear) {
                    this.lastTuningClear = clear;
                    setStyle(this.root, "--tuning-clear", `${clear}px`);
                    this.syncCoveredHud(true);
                }
            }
        } else if (this.lastTuningClear !== 0) {
            this.lastTuningClear = 0;
            this.lastTuningMeasureMs = 0;
            setStyle(this.root, "--tuning-clear", "");
            this.syncCoveredHud(true);
        }

        const config = this.renderer.config;
        const on = this.screen !== "lobby" && (config.showFps || config.showPerf);
        setShown(this.perf, on);
        if (!on) {
            this.lastPerfMode = -1;
            if (this.lastPerfH !== 0 || this.lastPerfClear !== 0 || this.lastPerfLift !== 0 || this.lastPerfLayoutKey !== "") {
                this.lastPerfH = 0;
                this.lastPerfClear = 0;
                this.lastPerfLift = 0;
                this.lastPerfShrinkAt = 0;
                this.lastPerfLayoutKey = "";
                this.stage.classList.remove("has-perf");
                setStyle(this.stage, "--perf-h", "");
                setStyle(this.stage, "--perf-clear", "");
                setStyle(this.stage, "--perf-lift", "");
                this.syncCoveredHud(true);
            }
            return;
        }
        const compact = viewW < 960 || this.viewH <= 560;
        const p = this.renderer.perf;
        const mode = (p.softwareRenderer ? 4 : 0) | (config.showPerf ? 2 : 0) | (compact ? 1 : 0);
        const rec = canvasRecoveryCount();
        const layoutKey = `${mode}|${this.viewW}x${this.viewH}|${this.unitPx.toFixed(2)}|${tuningOpen ? 1 : 0}|${this.programHud ? 1 : 0}|${this.dashHud.hudBtn.hidden ? 0 : 1}`;
        const layoutChanged = layoutKey !== this.lastPerfLayoutKey;
        if (
            !layoutChanged &&
            mode === this.lastPerfMode &&
            compact === this.lastPerfCompact &&
            rec === this.lastPerfRec &&
            now - this.lastPerfTextMs < 250
        ) {
            return;
        }
        this.lastPerfMode = mode;
        this.lastPerfCompact = compact;
        this.lastPerfRec = rec;
        this.lastPerfTextMs = now;
        const fps = `${p.fps.toFixed(1)} FPS`;
        const swCompact = p.softwareRenderer ? " · SW" : "";
        const swFull = p.softwareRenderer ? " · 软渲染" : "";
        const recCompact = rec > 0 ? ` · ctx${rec}` : "";
        const recFull = rec > 0 ? ` · ctx ${rec}` : "";
        const text = !config.showPerf
            ? `${fps}${swFull} · ${this.net.pingMs} ms${recFull}`
            : compact
              ? `${fps}${swCompact} · ${this.net.pingMs}ms · R${p.renderMs.toFixed(1)}ms · S${Math.round(p.spritesPerSec)}/s · D${state.lastDecodeUs.toFixed(0)}µs · ${p.visibleEntities}/${p.totalEntities}${recCompact}`
              : `${fps}${swFull} · ${this.net.pingMs} ms · draw ${p.renderMs.toFixed(1)} ms · spr ${p.spritesPerSec.toFixed(0)}/s · dec ${state.lastDecodeUs.toFixed(0)} µs · ent ${p.visibleEntities}/${p.totalEntities}${recFull}`;
        setText(this.perf, text);
        toggleClass(this.perf, "is-strip", compact);

        const hudRect = this.root.getBoundingClientRect();
        const perfRect = this.perf.getBoundingClientRect();
        const perfH = perfRect.height > 0 ? Math.ceil(perfRect.height) : 0;
        const bottomGap = tuningOpen ? 0 : Math.max(0, hudRect.bottom - perfRect.bottom);
        const perfClear = tuningOpen || perfH === 0 ? 0 : Math.ceil(hudRect.bottom - perfRect.top) + 4;
        const baseFloor = Math.max(Math.max(8, 12 * (this.unitPx / 18)), bottomGap);
        const perfLift = tuningOpen || perfClear === 0 ? 0 : Math.max(0, Math.ceil(perfClear - baseFloor));

        // Grow immediately to avoid overlap; hold height briefly before shrinking so wrap-edge digits do not jitter the mana HUD.
        let apply = layoutChanged || perfH > this.lastPerfH || (perfH === this.lastPerfH && (perfClear !== this.lastPerfClear || perfLift !== this.lastPerfLift));
        if (apply) {
            this.lastPerfShrinkAt = 0;
        } else if (perfH < this.lastPerfH) {
            if (this.lastPerfShrinkAt === 0) {
                this.lastPerfShrinkAt = now;
            } else if (now - this.lastPerfShrinkAt >= 3000) {
                this.lastPerfShrinkAt = 0;
                apply = true;
            }
        }
        this.lastPerfLayoutKey = layoutKey;
        if (apply) {
            const changed = perfH !== this.lastPerfH || perfClear !== this.lastPerfClear || perfLift !== this.lastPerfLift || !this.stage.classList.contains("has-perf");
            this.lastPerfH = perfH;
            this.lastPerfClear = perfClear;
            this.lastPerfLift = perfLift;
            if (changed) {
                this.stage.classList.add("has-perf");
                setStyle(this.stage, "--perf-h", perfH > 0 ? `${perfH}px` : "");
                setStyle(this.stage, "--perf-clear", perfClear > 0 ? `${perfClear}px` : "");
                setStyle(this.stage, "--perf-lift", perfLift > 0 ? `${perfLift}px` : "");
                this.syncCoveredHud(true);
            }
        }
    }
}
