import { ExpeditionHud } from "../../hud/expedition";
import { PortalTravel } from "../../hud/portalTravel";
import { DeathWaypointPicker, deathRespawnState, homecomingMates } from "../../hud/waypoints";
import {
    fieldLoadout,
    isAtCheckpoint,
    onEditWeapons,
    onFieldGearChange,
    refreshFieldGearLocale,
} from "../../hud/fieldGear";
import type { CoreUnit } from "../../../../shared/src/account";
import { account, adoptUnit, creditPvpReward, refreshAccount, submit } from "../../account";
import { HomePage } from "../home/homePage";
import { isModalOpen, onOverlayChange } from "../overlay";
import { closePanel, openPanel, openPanelId, refreshPanelLocale, syncPanel, type PanelId } from "../panels";
import { closeStarter, openStarter, refreshStarterLocale } from "../panels/starter";
import { BarFill } from "../components/bar";
import { rarityTextColor } from "../components/barrelCell";
import { LoadoutRows } from "../components/loadoutRows";
import { createPowerTag, setPower } from "../components/powerTag";
import { setUiRenderContext } from "../components/renderContext";
import { createRewardPill } from "../components/rewardPill";
import { DEFAULT_TANK_LEVEL, RARITIES, xpToNext } from "../../../../shared/src";
import { EXPEDITION } from "../../../../shared/src/catalog/expedition";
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
    MatchPhase,
    MatchTeam,
    SERVER_NOTIFICATION_IDS,
    TetherKind,
    type CompactLoadout,
    type LoadoutWeapon,
} from "../../../../shared/src";
import { ActiveLoadoutSync } from "../../hangar/activeLoadout";
import { HangarOverlay } from "../../hangar/hangarOverlay";
import type { LoadoutStore } from "../../hangar/store";
import { AbilityHud } from "../../hud/abilityHud";
import { DashHud } from "../../hud/dashHud";
import { DamageMeterPanel } from "../../hud/damageMeterPanel";
import { EffectsBar } from "../../hud/effectsBar";
import { MatchHud } from "../../hud/matchHud";
import { RoomChat } from "../../hud/roomChat";
import { SandboxToolbar } from "../../hud/sandboxToolbar";
import { SquadInvites } from "../../hud/squadInvites";
import { Vitals } from "../../hud/vitals";
import {
    formatKillerName,
    formatPercent,
    formatValidationError,
    getLocale,
    localizeText,
    onLocaleChange,
    t,
} from "../../i18n";
import type { InputController } from "../../input/controller";
import type { DiepNetClient } from "../../net/client";
import { ArenaFlags, ColorId } from "../../protocol/constants";
import { NOTIFICATION_FADE_MS, type NotificationItem, type WorldState } from "../../protocol/state";
import type { ColorPalette } from "../../render/colors";
import { TankSpriteCache, type TankPreviewSource } from "../../render/geometry";
import type { WorldRenderer } from "../../render/world";
import { el, formatDuration, formatNumber, formatScoreShort, noFocus, setShown, setStyle, setText, shade, toggleClass } from "./dom";
import { ArenaPanels } from "./panels";
import { type Convars, PHRASES_KEY, TOGGLES, formatKeyCode, loadPrefs } from "./settings";
import { TankCanvas } from "./tankCanvas";

type Screen = "lobby" | "game" | "death" | "wait" | "prep" | "result" | "travel";

/** Screens with the menu button in the corner; on the home page the settings button does its work. */
const MENU_SCREENS: ReadonlySet<Screen | ""> = new Set<Screen>(["lobby", "death", "prep", "result"]);
const DEATH_HANDOFF_MS = 500;
const MAX_TOASTS = 6;
const MAX_TOASTS_COMPACT = 3;
const REWARD_MS = 4000;
const REWARD_FADE_MS = 250;
/** Gap in CSS pixels that HUD parts keep from an open in-game panel before they are hidden. */
const PANEL_CLEARANCE = 2;

interface BoardRow {
    li: HTMLLIElement;
    fill: BarFill;
    power: HTMLElement;
    before: HTMLElement;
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
    private readonly effectsBar: EffectsBar;
    private readonly matchHud: MatchHud;
    private readonly sandboxToolbar: SandboxToolbar;
    private readonly damageMeterPanel: DamageMeterPanel;
    private readonly expedition!: ExpeditionHud;
    private readonly invites: SquadInvites;
    private readonly vitals: Vitals;
    public readonly chat!: RoomChat;
    private readonly badges: HTMLElement;
    private readonly combatChip: HTMLElement;
    private readonly scoreBar: HTMLElement;
    private readonly scoreFill = new BarFill(1);
    private readonly scoreLabel: HTMLElement;
    private readonly bountyBadge: HTMLElement;
    private readonly bountyTip: HTMLElement;
    private readonly levelBar: HTMLElement;
    private readonly levelFill = new BarFill();
    private readonly levelLabel: HTMLElement;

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
    private prepSyncedThisCountdown = false;

    private readonly wait: HTMLElement;
    private readonly perf: HTMLElement;
    private hudCovered = false;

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
    private lastSpawnAtMs = 0;
    private lastPlayerKey = 0;
    private lastDpr = 1;
    private sawTouch = false;
    private pendingTestDriveLoadout: CompactLoadout | null = null;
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
        this.matchHud = new MatchHud(this.net, this.loadouts, this.sprites, this.palette, (id) =>
            this.selectNextLoadout(id)
        );
        this.sandboxToolbar = new SandboxToolbar(
            this.net,
            this.loadouts,
            () => this.openHangar(),
            (loadout) => this.net.sendSetLoadout(loadout)
        );

        const applyPrefs = () => {
            document.documentElement.dataset.motion = this.prefs.motion ? "on" : "off";
            this.input?.setAbilityKey(this.prefs.abilityKey);
            this.input?.setDashKey(this.prefs.dashKey);
            this.input?.setAutoTurretKey(this.prefs.autoTurretKey);
            this.abilityHud.setKeyLabel(formatKeyCode(this.prefs.abilityKey, "F"));
            this.dashHud.setKeyLabel(formatKeyCode(this.prefs.dashKey, "Shift"));
            this.expedition?.syncButtons();
            this.syncMinimapAction();
            this.syncPhrasesKey();
            this.viewW = 0; // re-scale on the next frame
        };
        this.panels = new ArenaPanels(convars, this.prefs, applyPrefs, sourceLink);
        applyPrefs();

        this.home = new HomePage(net, loadouts, renderer, {
            openHangar: () => this.openHangar(),
            openSettings: () => {
                closePanel();
                this.panels.toggle("settings");
            },
            openPanel: (id) => this.openPanel(id),
            isBusy: () => this.isAnyFullscreenOverlayOpen() || this.isConsoleOpen(),
            closeOverlays: () => {
                closePanel();
                closeStarter();
                this.hangar.closeNow();
            },
        });
        onOverlayChange(() => this.syncOverlays());
        // Without waiting for the next frame, which can take a while on a slow device
        onFieldGearChange(() => this.syncCoveredHud());

        this.hangar = new HangarOverlay(this.loadouts, this.sprites, this.palette, {
            isConsoleOpen: this.isConsoleOpen,
            skillKey: () => formatKeyCode(this.prefs.abilityKey),
            isLive: () =>
                Boolean(this.net.state.zone) ||
                (this.screen === "game" && this.net.state.serverGamemode === "sandbox"),
            onTestDrive: (loadout) => this.startSandboxTestDrive(loadout),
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
        });

        onEditWeapons(() => this.openHangar());

        // Top right
        const mapCanvas = el("canvas", "", { "aria-hidden": "true" });
        this.mapCtx = mapCanvas.getContext("2d")!;
        this.mapBox = el("div", "ah-map", {}, [mapCanvas]);
        noFocus(this.mapBox);
        this.mapBox.addEventListener("click", () => {
            if (
                this.screen !== "game" ||
                !resolveZoneId(this.net.state.serverGamemode) ||
                this.isAnyFullscreenOverlayOpen() ||
                this.panels.isOpen ||
                this.chat.isOpen ||
                this.isConsoleOpen()
            ) {
                return;
            }
            this.expedition.toggleMap();
        });
        this.players = el("div", "ah-players ol");
        this.boardHeadEl = el("div", "ah-board-head ol", {}, [t("hud.scoreboard")]);
        this.boardList = el("ol");
        this.board = el("section", "ah-board", { "aria-label": t("hud.scoreboard") }, [this.boardHeadEl, this.boardList]);
        this.damageMeterPanel = new DamageMeterPanel(this.net);
        this.chat = new RoomChat(this.net, () => this.input?.resetHeld());
        this.syncPhrasesKey();
        this.expedition = new ExpeditionHud(
            this.net,
            () => this.chat.isOpen || this.isConsoleOpen() || this.isAnyFullscreenOverlayOpen() || this.panels.isOpen,
            (code) => this.isBoundKey(code),
            (id) => this.openPanel(id),
            () => this.prefs.mapKey,
            () => this.measureTopCenterClearance()
        );
        this.invites = new SquadInvites(this.net, this.renderer, (text) => this.expedition.notice(text, 2));
        this.tr = el("div", "ah-tr", {}, [this.mapBox, this.expedition.title, this.players, this.board, this.damageMeterPanel.root]);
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
        const continueBtn = el("button", "ab ab-blue ah-continue", { type: "button" }, [t("death.continue")]);
        this.continueBtn = continueBtn;
        noFocus(continueBtn);
        continueBtn.addEventListener("click", () => {
            if (
                this.net.state.isShowingDeathScreen() &&
                this.getRespawnRemainingMs(this.net.state, performance.now()) <= 0
            ) {
                this.net.sendToRespawn();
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
            } else if (this.screen === "prep") {
                this.matchHud.refreshPrepLoadouts(this.lastDpr);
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
        this.vitals = new Vitals(this.net, this.sprites, () => {
            this.expedition.beforeLeaving();
            // For 30 seconds a 3v3 room takes a returning player straight back into the match, not to the home page
            const mode = this.net.currentGamemode === "3v3" ? this.home.ffaTarget : this.net.currentGamemode;
            this.home.connect(mode, this.net.getSandboxRoomCode());
        });
        this.vitals.row.append(this.perf);
        this.root.append(this.frostVignette, this.blindVignette, this.blindBanner, this.lockBanner, this.scrim, this.wait, this.tr, this.matchHud.barRoot, this.toasts,
            this.sandboxToolbar.root, this.player, this.dashHud.touchBtn,
            this.home.root, this.death, this.matchHud.prepRoot, this.matchHud.resultRoot, this.chat.root,
            this.panels.menu, this.panels.modal, this.hangar.root, this.vitals.row, this.vitals.root, this.expedition.root,
            this.bountyTip, this.expedition.mapOverlay.root, this.invites.root, ...this.home.layers, this.travel.root);
        stage.append(this.root);

        window.addEventListener("pointerdown", (e) => {
            if (e.pointerType === "touch") this.sawTouch = true;
            else if (e.pointerType === "mouse") this.sawTouch = false;
        }, { passive: true });
        window.addEventListener("keydown", (e) => {
            this.sawTouch = false;
            if (e.repeat || e.isComposing || e.keyCode === 229) return;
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
            new ResizeObserver(() => this.measureTopRight()).observe(this.tr);
            // The bar wraps on phones; chat log, toasts and warnings start below it
            const { barRoot } = this.matchHud;
            // Docked panels, and on phones the chat log, start below the health bars, however many mates there are
            const { root: vitals } = this.vitals;
            const left = new ResizeObserver(() => {
                setStyle(this.root, "--match-bar-h", `${barRoot.offsetHeight}px`);
                setStyle(this.root, "--own-bottom", `${this.vitals.ownBottom + 8}px`);
                setStyle(this.root, "--dock-top", `${vitals.offsetTop + vitals.offsetHeight + 10}px`);
            });
            left.observe(vitals);
            left.observe(barRoot);
            const top = new ResizeObserver(() => this.measureTopCentre());
            top.observe(barRoot);
            top.observe(this.expedition.bossBar);
        }
        onLocaleChange(() => this.applyLocale());
    }

    /** Hides every HUD part that an open in-game panel would cut through or cover. */
    private syncCoveredHud(): void {
        const open = this.screen === "game" && (this.expedition.isPanelOpen || this.expedition.isMapOpen || this.hangar.isOpen);
        if (!open && !this.hudCovered) return;
        this.hudCovered = open;
        const panel = open
            ? this.root.querySelector(
                  ".hg-overlay.is-on > .hg-shell, .pn-host > .pn, .fg-host > .ap, .zone-stat-panel:not([hidden]), .zm-wrap:not([hidden]) .zm-panel"
              )
            : null;
        const cover = panel?.getBoundingClientRect();
        const parts = [
            ...this.expedition.parts,
            ...this.chat.parts,
            ...this.vitals.parts,
            this.player,
            this.mapBox,
            this.expedition.title,
            this.players,
            this.board,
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
        const clickable = this.screen === "game" && Boolean(resolveZoneId(this.net.state.serverGamemode));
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

    /** Lowest visible bottom edge among top-centre elements (toasts, match bar, vision banners, top chat on phones) relative to HUD top. */
    private measureTopCenterClearance(): number {
        const hudTop = this.root.getBoundingClientRect().top;
        let maxBottom = 0;
        if (this.matchHud.barRoot.offsetHeight > 0) {
            maxBottom = Math.max(maxBottom, this.matchHud.barRoot.getBoundingClientRect().bottom - hudTop);
        }
        for (const banner of [this.blindBanner, this.lockBanner]) {
            if (banner.classList.contains("is-on") && banner.offsetHeight > 0) {
                maxBottom = Math.max(maxBottom, banner.getBoundingClientRect().bottom - hudTop);
            }
        }
        for (const child of this.toasts.children) {
            if (child instanceof HTMLElement && child.offsetHeight > 0) {
                maxBottom = Math.max(maxBottom, child.getBoundingClientRect().bottom - hudTop);
            }
        }
        // On portrait phones the chat log stacks near the top, right under the Boss banner
        if (this.viewW <= 600) {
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
        this.home.root.inert = open || this.screen !== "lobby";
        this.panels.setShown(!open && MENU_SCREENS.has(this.screen), this.screen === "lobby");
        if (open) this.input?.resetHeld();
        this.syncCoveredHud();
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
        refreshFieldGearLocale();
        this.expedition.applyLocale();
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
        this.effectsBar.applyLocale();
        this.matchHud.applyLocale();
        this.sandboxToolbar.applyLocale();
        this.damageMeterPanel.applyLocale();
        this.chat.applyLocale();
        this.input?.applyLocale();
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
            this.panels.isOpen ||
            this.expedition.isTreeCovering ||
            (this.expedition.isMapOpen && this.touchQuery.matches)
        );
    }

    /** Bag, crafting, bestiary or shop: beside the buttons in a zone, in the middle of the home page. */
    private openPanel(id: PanelId): void {
        const live = this.screen === "game";
        this.panels.close();
        openPanel(id, {
            live,
            zone: live ? resolveZoneId(this.net.state.serverGamemode) : null,
            submit: async (action, body) => {
                const result = await submit(action, body);
                if (this.net.state.zone) this.net.refreshGear();
                return result;
            },
            openHangar: (kind, rarity) => this.openHangar({ kind, rarity }),
        });
    }

    /** `barrel`: the one to look at in the weapon tab. */
    public openHangar(barrel?: Pick<LoadoutWeapon, "kind" | "rarity">): void {
        const { zone, serverGamemode } = this.net.state;
        const canOpen =
            this.screen === "lobby" || (this.screen === "game" && (serverGamemode === "sandbox" || Boolean(zone)));
        if (!canOpen || this.hangar.isOpen) return;
        // There is nothing to edit without a core
        if (this.screen === "lobby" && this.home.needsStarter) {
            openStarter();
            return;
        }
        this.expedition.closePanels();
        closePanel();
        this.adoptZoneUnit();
        this.loadouts.syncMode((this.isHome ? this.home.gamemode : this.net.currentGamemode) !== "sandbox");
        this.hangar.open(this.lastDpr, barrel);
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

    private startSandboxTestDrive(loadout: CompactLoadout): void {
        this.hangar.closeNow();
        if (this.net.state.isAlive() && this.net.state.serverGamemode === "sandbox") {
            this.net.sendSetLoadout(loadout);
            return;
        }
        this.pendingTestDriveLoadout = loadout;
        this.home.select("sandbox");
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
        if (this.screen === "game" || this.screen === "wait" || this.screen === "prep" || this.screen === "result") {
            this.chat.open();
            return;
        }
        if (state.isShowingDeathScreen()) {
            if (this.getRespawnRemainingMs(state, performance.now()) <= 0) {
                this.net.sendToRespawn();
            }
        } else if (!state.isAlive() && !state.isWaitingStart()) {
            this.home.press();
        }
    }

    private getRespawnRemainingMs(state: WorldState, now: number): number {
        if (state.zone) return Math.max(0, state.zone.respawn - (now - state.zoneReceived));
        const match = state.match;
        if (!match || match.selfRespawnRemainingMs <= 0) return 0;
        const elapsed = Math.max(0, now - match.receivedAtMs);
        return Math.max(0, match.selfRespawnRemainingMs - elapsed);
    }

    private get reducedMotion(): boolean {
        return this.motionQuery.matches || !this.prefs.motion;
    }

    private measureTopRight(): void {
        const visible = !this.mapBox.hidden || !this.board.hidden || !this.players.hidden;
        this.topRightBottom = visible ? this.tr.offsetTop + this.tr.offsetHeight : 0;
        if (!this.mapBox.hidden && this.mapBox.offsetWidth > 0 && this.mapBox.offsetHeight > 0) {
            const left = this.tr.offsetLeft + this.mapBox.offsetLeft;
            let bottom = this.tr.offsetTop + this.mapBox.offsetTop + this.mapBox.offsetHeight;
            for (const line of [this.expedition.title, this.players]) {
                if (line.offsetHeight > 0) bottom = Math.max(bottom, this.tr.offsetTop + line.offsetTop + line.offsetHeight);
            }
            this.renderer.setLeaderArrowAvoidTopRight(left, bottom);
            const stackBottom =
                !this.board.hidden && this.board.offsetHeight > 0
                    ? Math.max(bottom, this.tr.offsetTop + this.board.offsetTop + this.board.offsetHeight)
                    : bottom;
            setStyle(this.root, "--map-bottom", `${stackBottom}px`);
        } else {
            this.renderer.setLeaderArrowAvoidTopRight(0, 0);
        }
    }

    /** Where the match bar or the zone bars begin; the performance line has to end before it, and phone layout stacks below them. */
    private measureTopCentre(): void {
        const bars = [this.matchHud.barRoot, this.expedition.bossBar].filter((bar) => bar.offsetWidth > 0);
        this.topCentreLeft = Math.min(this.viewW, ...bars.map((bar) => bar.getBoundingClientRect().left));
        setStyle(this.root, "--zone-boss-h", `${this.expedition.bossBar.offsetHeight}px`);
    }

    private setScreen(screen: Screen): void {
        if (screen === this.screen) return;
        this.screen = screen;
        this.root.dataset.screen = screen;
        if (
            screen !== "lobby" &&
            !(screen === "game" && this.net.state.serverGamemode === "sandbox") &&
            this.hangar.isOpen
        ) {
            this.hangar.closeNow();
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
        this.unitPx = 18 * u;
        setStyle(this.root, "--u", u.toFixed(4));
        this.compact = viewW <= 560 || viewH <= 520;
        if (this.root.hasAttribute("data-compact") !== this.compact) this.root.toggleAttribute("data-compact", this.compact);
        this.measureTopRight();
        this.measureTopCentre();
    }

    /** The home page paints the canvas itself. */
    public get isHome(): boolean {
        return this.screen === "lobby";
    }

    public render(ctx: CanvasRenderingContext2D, state: WorldState, viewW: number, viewH: number, dpr: number,
        now: number, dtSec: number): void {
        const alive = state.isAlive();
        if (alive && !this.wasAlive) this.lastSpawnAtMs = now;
        this.wasAlive = alive;
        if (!alive || this.hangar.isOpen) this.adoptZoneUnit();
        this.loadouts.syncMode(this.home.gamemode !== "sandbox");
        const matchUi = this.matchHud.update(state, now, dpr);
        const deathScreen = !matchUi.showPrep && !matchUi.showResult && state.isShowingDeathScreen();
        const waiting = !matchUi.showPrep && !matchUi.showResult && state.isWaitingStart();
        this.travel.update(now);
        const travelling = this.travel.active && !alive;
        const lobby = !travelling && !matchUi.showPrep && !matchUi.showResult && !alive && !deathScreen && !waiting;
        this.layout(viewW, viewH);
        const nextScreen: Screen = travelling
            ? "travel"
            : matchUi.showResult
            ? "result"
            : matchUi.showPrep
              ? "prep"
              : alive
                ? "game"
                : deathScreen
                  ? "death"
                  : waiting
                    ? "wait"
                    : "lobby";
        this.setScreen(nextScreen);
        setCombatMode(lobby || travelling ? null : this.net.currentGamemode);
        this.expedition.update(alive, now, dpr, this.reducedMotion);
        toggleClass(
            this.root,
            "has-zone-map-full",
            this.expedition.isMapOpen && (this.compact || this.touchQuery.matches || viewW <= 760)
        );
        this.invites.update(alive && !this.isAnyFullscreenOverlayOpen(), this.expedition.isTopFree, now, viewW);
        this.vitals.update(alive, now, dpr, this.unitPx);
        this.activeLoadout.update(alive);
        toggleClass(this.root, "has-match-bar", matchUi.barVisible);

        if (matchUi.showPrep) {
            if (!this.prepSyncedThisCountdown && state.accepted) {
                this.prepSyncedThisCountdown = true;
                const selected = this.loadouts.getSelectedRecord();
                if (selected && !selected.needsAdjustment) {
                    this.net.sendSpawn(this.home.playerName, selected.loadout.id);
                }
            }
        } else {
            this.prepSyncedThisCountdown = false;
        }

        this.lastDpr = dpr;
        this.hangar.update(dpr);

        state.pruneNotifications(now);

        // Pending Hangar "试驾（沙盒）" auto-spawn once the newly created Sandbox room completes handshake
        if (this.pendingTestDriveLoadout) {
            if (this.net.status === "disconnected") {
                this.pendingTestDriveLoadout = null;
            } else if (state.accepted && state.serverGamemode === "sandbox" && !alive) {
                const tdLoadout = this.pendingTestDriveLoadout;
                this.pendingTestDriveLoadout = null;
                this.home.saveName();
                this.net.sendSpawn(this.home.playerName, tdLoadout);
            }
        }

        if (lobby) this.home.update(ctx, viewW, viewH, this.unitPx, dpr, now, this.isAnyFullscreenOverlayOpen());
        const freezeDetail = alive ? state.selfEffects.find((e) => e.effectId === "freeze") : undefined;
        const frostPts = freezeDetail ? (freezeDetail.frozen ? 100 : Math.max(0, Math.min(100, freezeDetail.stacks))) : 0;
        const frostFrozen = Boolean(freezeDetail?.frozen);
        const frostOn = frostPts > 0 || frostFrozen;
        const frostStrength = frostFrozen ? 1 : frostPts > 0 ? 0.18 + 0.54 * (frostPts / 100) : 0;
        toggleClass(this.frostVignette, "is-on", frostOn);
        toggleClass(this.frostVignette, "is-frozen", frostFrozen);
        this.frostVignette.style.setProperty("--frost-strength", frostStrength.toFixed(3));
        this.frostVignette.dataset.frostPoints = String(frostPts);
        this.frostVignette.dataset.frozen = frostFrozen ? "true" : "false";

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
        this.sandboxToolbar.update(state, alive);
        const chatAllowed =
            this.prefs.chat &&
            !lobby &&
            !this.isAnyFullscreenOverlayOpen();
        this.chat.update(chatAllowed, now, this.touchQuery.matches);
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
        this.effectsBar.update(state, alive, now);
        this.updatePlayer(state, alive, dtSec, now);
        this.updateTopRight(state, alive, deathScreen, dpr);
        this.updateRewards(state);
        this.updateToasts(state, alive || (state.match !== null && deathScreen), now);
        this.updateDeath(state, deathScreen, now, dpr);
        if (waiting && state.arena) {
            const arena = state.arena, secs = Math.max(0, Math.ceil(arena.ticksUntilStart * 0.04));
            setText(this.wait, (arena.arenaFlags & ArenaFlags.gameReadyStart) !== 0
                ? t("wait.startingIn", { secs }) : t("wait.playersNeeded", { count: arena.playersNeeded }));
        }
        this.updatePerf(state, viewW);
        syncPanel();
        this.syncCoveredHud();
    }

    private displayUnit(state: WorldState) {
        if (state.zone) return state.zone.unit;
        if (state.serverGamemode !== "sandbox" && state.camera?.level === DEFAULT_TANK_LEVEL) {
            return account?.cores.find(u => u.level >= DEFAULT_TANK_LEVEL);
        }
    }

    private hideBountyTip(): void {
        this.bountyTipHovered = false;
        this.bountyTipPinned = false;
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
        const hud = this.root.getBoundingClientRect();
        const anchor = this.combatChip.classList.contains("is-on") ? this.combatChip : this.scoreBar;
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
        const unit = this.displayUnit(state);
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
            if (Math.abs(target - this.displayLevel) > 0.6) this.displayLevel = target;
            else this.displayLevel += (target - this.displayLevel) * smooth;
            const coreName = CORE_BY_ID[unit.core] ? localizeText(CORE_BY_ID[unit.core].name) : unit.core;
            const xpStr = t("zone.xpDetail", { cur: unit.xp, max: maxXp });
            this.levelFill.set(this.displayLevel, this.palette.xpBarColor);
            setText(this.levelLabel, `${t("zone.xpLabel", { level: unit.level, core: coreName })} · ${xpStr}`);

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
            const level = unit?.level ?? cam.level;
            const target = unit ? unit.xp / xpToNext(level) : cam.levelbarMax > 0 ? Math.max(0, Math.min(1, cam.levelbarProgress / cam.levelbarMax)) : 1;
            if (Math.abs(target - this.displayLevel) > 0.6) this.displayLevel = target;
            else this.displayLevel += (target - this.displayLevel) * smooth;
            if (Math.abs(cam.cameraScore - this.displayScore) > 50000 || cam.cameraScore < this.displayScore) this.displayScore = cam.cameraScore;
            else this.displayScore += (cam.cameraScore - this.displayScore) * smooth;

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

    private updateTopRight(state: WorldState, alive: boolean, deathScreen: boolean, dpr: number): void {
        const arena = state.arena;
        const config = this.renderer.config;
        const mapOn = config.showMinimap && !!arena;
        const box = mapOn && (alive || deathScreen || config.minimapViewport);
        const playerCount = state.globalPlayerCount;
        const inOverlay = this.screen === "prep" || this.screen === "result";
        const rows =
            !inOverlay && this.showScoreboard && arena && (arena.arenaFlags & ArenaFlags.hiddenScores) === 0
                ? Math.min(10, arena.scoreboardAmount)
                : 0;
        let changed = false;
        if (this.mapBox.hidden === box) { this.mapBox.hidden = !box; changed = true; }
        const showPlayers = mapOn && playerCount > 0 && !this.screen.startsWith("lobby") && !inOverlay;
        if (this.players.hidden === showPlayers) { this.players.hidden = !showPlayers; changed = true; }
        if (this.board.hidden === rows > 0) { this.board.hidden = rows <= 0; changed = true; }
        toggleClass(this.board, "is-team-board", state.match !== null);
        if (showPlayers) setText(this.players, playerCount === 1 ? t("hud.playerCountOne") : t("hud.playerCount", { count: playerCount }));
        const isZoneMap = Boolean(resolveZoneId(state.serverGamemode));
        const square = isZoneMap && arena !== null && arena.rightX - arena.leftX === arena.bottomY - arena.topY;
        toggleClass(this.mapBox, "is-zone-map", isZoneMap && !square);
        this.syncMinimapAction();
        if (box) {
            if (isZoneMap && !square) {
                const mapW = Math.round((this.compact ? 9.2 : 13.4) * this.unitPx);
                const mapH = Math.round(mapW * 0.42);
                this.renderer.drawMinimapView(this.mapCtx, state, mapW, dpr, this.palette.background, mapH);
            } else {
                const size = this.compact ? (isZoneMap ? 5.5 : 7) : 9.4;
                this.renderer.drawMinimapView(this.mapCtx, state, Math.round(size * this.unitPx), dpr, this.palette.background);
            }
        }

        if (rows > 0 && arena) {
            while (this.boardRows.length < rows) {
                const fill = new BarFill(), icon = new TankCanvas(this.sprites), power = createPowerTag("ah-board-power");
                const before = el("b"), name = el("b", "ah-board-name"), after = el("b");
                const li = el("li", "", {}, [fill.root, power, el("span", "ol", {}, [before, name, after]), icon.el]);
                this.boardList.append(li);
                this.boardRows.push({ li, fill, power, before, name, after, icon });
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
                // Only the name may give way when a row is too narrow; score and kills stay readable
                const [before, after] = (state.match !== null
                    ? t("match.boardKills", { name: "\0", kills: Math.round(score) })
                    : `\0 - ${formatScoreShort(score)}`).split("\0");
                setText(row.before, before);
                setText(row.name, displayName);
                setText(row.after, after);
                const power = state.pvpPower?.rows[i];
                setPower(row.power, power);
                toggleClass(row.li, "has-power", power !== undefined);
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
        if (this.damageMeterPanel.update(state, alive)) {
            changed = true;
        }
        if (changed) this.measureTopRight();
    }

    /** FFA kills pay out next to the kill message; a 3v3 win shows inside the result screen, where nothing overlaps it. */
    private updateRewards(state: WorldState): void {
        for (const reward of state.pvpRewards.splice(0)) {
            creditPvpReward(reward);
            if (state.match) {
                this.matchHud.addReward(reward);
                continue;
            }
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
            if (!alive && (this.chat.root.hidden || (item.id !== SERVER_NOTIFICATION_IDS.CHAT_RATE_LIMIT &&
                item.id !== SERVER_NOTIFICATION_IDS.CHAT_MUTED && item.id !== SERVER_NOTIFICATION_IDS.CHAT_MUTE_RESULT &&
                item.id !== SERVER_NOTIFICATION_IDS.GIVE_RESULT))) continue;
            if (shown >= (this.compact ? MAX_TOASTS_COMPACT : MAX_TOASTS)) break;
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
                setStyle(node, "--c", `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},.55)`);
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
        this.deathNextLoadouts.render(this.lastDpr, this.net.state.match?.selfTeam);
    }

    private async selectNextLoadout(id: string): Promise<{ ok: boolean; message: string }> {
        const rec = this.loadouts.getRecordById(id);
        if (!rec) return { ok: false, message: "" };
        if (rec.needsAdjustment) {
            this.net.state.lastLoadoutError = "";
            return { ok: false, message: t("death.nextLoadoutInvalidHint", { name: rec.loadout.name }) };
        }
        const previous = this.loadouts.getSelectedId();
        const res = await this.loadouts.selectById(id);
        if (!res.ok) {
            return { ok: false, message: formatValidationError(res.error) };
        }
        // The Novice room would refuse it at the next spawn and leave the player on the home screen
        if (this.net.currentGamemode === "ffa-novice" && this.loadouts.noviceBlock()) {
            if (previous) await this.loadouts.selectById(previous);
            return { ok: false, message: formatValidationError({ code: "NOVICE_ONLY", params: {} }) };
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
                level: String(this.displayUnit(state)?.level ?? cam.level),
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
            const selfTeam = state.match?.selfTeam;
            const deathBodyColor =
                selfTeam === MatchTeam.Blue
                    ? ColorId.TeamBlue
                    : selfTeam === MatchTeam.Red
                      ? ColorId.TeamRed
                      : ColorId.Tank;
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
                deathBodyColor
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
            setText(this.continueBtn, t("match.respawnWait", { secs }));
            setText(this.deathHint, t("match.respawnHint"));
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

    private updatePerf(state: WorldState, viewW: number): void {
        const config = this.renderer.config;
        const on = config.showFps || config.showPerf;
        setStyle(this.root, "--row-left", `${Math.round(this.perfLeftOffset)}px`);
        setShown(this.perf, on);
        if (!on) return;
        const p = this.renderer.perf;
        const strip = viewW <= 600;
        // The longest text of each form must fit between ×, also while it asks, and what is at the top centre
        const room = this.topCentreLeft - this.perfLeftOffset - 80;
        const compact = viewW < 760 || this.viewH <= 520 || room < 440;
        const fps = `${p.fps.toFixed(1)} FPS`;
        const text = !config.showPerf || (!strip && room < 320) ? fps : compact
            ? `${fps} · ${this.net.pingMs}ms · R${p.renderMs.toFixed(1)}ms · D${state.lastDecodeUs.toFixed(0)}µs · ${p.visibleEntities}/${p.totalEntities}`
            : `${fps} · ${this.net.pingMs} ms · render ${p.renderMs.toFixed(2)} ms · decode ${state.lastDecodeUs.toFixed(0)} µs · ent ${p.visibleEntities}/${p.totalEntities}`;
        setText(this.perf, text);
        // On phones the top corners belong to the buttons and the minimap: the line runs above them
        toggleClass(this.perf, "is-strip", strip);
    }
}
import { setCombatMode } from "../../combat";
