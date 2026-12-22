import { ExpeditionHud } from "../../hud/expedition";
import { isFieldEditorOpen, isFieldGearOpen, onFieldGearChange, refreshFieldGearLocale } from "../../hud/fieldGear";
import type { CoreUnit } from "../../../../shared/src/account";
import { adoptUnit, createWallet, creditPvpReward, renderWallet } from "../../account";
import {
    isBestiaryOverlayOpen,
    onBestiaryOverlayChange,
    refreshBestiaryOverlayLocale,
} from "../../bestiary";
import {
    isInventoryOverlayOpen,
    onInventoryOverlayChange,
    refreshInventoryOverlayLocale,
} from "../../inventory";
import {
    isSquadOverlayOpen,
    onSquadOverlayChange,
    refreshSquadOverlayLocale,
} from "../expedition/squadOverlay";
import {
    isZonePickerOpen,
    onZonePickerChange,
    openZonePicker,
    refreshZonePickerLocale,
} from "../expedition/zonePicker";
import { createPowerTag, powerTag, setPower } from "../components/powerTag";
import { setUiRenderContext } from "../components/renderContext";
import { createRewardPill } from "../components/rewardPill";
import { LEVELS, RARITIES } from "../../../../shared/src";
import { resolveZoneId } from "../../render/zoneTheme";
import {
    CORE_BY_ID,
    EFFECT_BIT_BY_ID,
    MatchPhase,
    MatchTeam,
    SERVER_NOTIFICATION_IDS,
    TetherKind,
    loadoutFP,
    normalizeSandboxRoomCode,
    validateLoadout,
    type BuildInfoRecord,
    type CompactLoadout,
    type Loadout,
} from "../../../../shared/src";
import { ActiveLoadoutSync } from "../../hangar/activeLoadout";
import { HangarOverlay } from "../../hangar/hangarOverlay";
import { EXPEDITION } from "../../../../shared/src/catalog/expedition";
import { LoadoutStore, loadoutToPreviewBuild } from "../../hangar/store";
import { AbilityHud } from "../../hud/abilityHud";
import { DamageMeterPanel } from "../../hud/damageMeterPanel";
import { EffectsBar } from "../../hud/effectsBar";
import { MatchHud } from "../../hud/matchHud";
import { RoomChat } from "../../hud/roomChat";
import { SandboxToolbar, copyTextWithFallback } from "../../hud/sandboxToolbar";
import {
    SUPPORTED_LOCALES,
    formatKillerName,
    formatValidationError,
    getLocale,
    localizeText,
    modeLabel,
    onLocaleChange,
    setLocale,
    t,
    type LocaleCode,
} from "../../i18n";
import type { InputController } from "../../input/controller";
import type { DiepNetClient } from "../../net/client";
import { ArenaFlags, ColorId } from "../../protocol/constants";
import { NOTIFICATION_FADE_MS, type NotificationItem, type WorldState } from "../../protocol/state";
import type { ColorPalette } from "../../render/colors";
import { TankSpriteCache, type TankPreviewSource } from "../../render/geometry";
import type { WorldRenderer } from "../../render/world";
import { el, formatDuration, formatNumber, formatScoreShort, noFocus, paint, setShown, setStyle, setText, toggleClass } from "./dom";
import { ICONS } from "./icons";
import { ArenaPanels } from "./panels";
import { FfaRooms, isFfaMode } from "./ffaRooms";
import { type Convars, TOGGLES, formatKeyCode, loadPrefs } from "./settings";
import { TankCanvas } from "./tankCanvas";

type Screen = "lobby" | "game" | "death" | "wait" | "prep" | "result";

const MODE_COLORS = ["#00b2e1", "#00e16e", "#f14e54", "#bf7ff5", "#768dfc", "#fcc376", "#f177dd"];
const DEATH_HANDOFF_MS = 500;
const MAX_TOASTS = 6;
const MAX_TOASTS_COMPACT = 3;
const REWARD_MS = 4000;
const REWARD_FADE_MS = 250;
/** Gap in CSS pixels that HUD parts keep from an open in-game panel before they are hidden. */
const PANEL_CLEARANCE = 2;

interface BoardRow {
    li: HTMLLIElement;
    fill: HTMLElement;
    power: HTMLElement;
    before: HTMLElement;
    name: HTMLElement;
    after: HTMLElement;
    icon: TankCanvas;
}

interface DeathSummary { tick: number; tank: TankPreviewSource | null; name: string; killer: string; score: string; level: string; time: string }

/** The standalone page's DOM interface for lobby, in-game HUD, and death screen. */
export class ArenaHud {
    public showScoreboard = true;
    public topRightBottom = 0;
    public perfLeftOffset = 6;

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
    private readonly langSwitch: HTMLElement;
    private readonly langButtons = new Map<LocaleCode, HTMLButtonElement>();
    private readonly lobby: HTMLElement;
    private readonly lobbyCalledEl: HTMLElement;
    private readonly lobbyEnterHintEl: HTMLElement;
    private readonly nameInput: HTMLInputElement;
    private readonly playBtn: HTMLButtonElement;
    private readonly playLabelEl: HTMLElement;
    private readonly modes: HTMLElement;
    private readonly modeButtons = new Map<string, HTMLButtonElement>();
    private readonly sandboxBar: HTMLElement;
    private readonly sandboxCodeRow: HTMLElement;
    private readonly sandboxCodeLabelEl: HTMLElement;
    private readonly sandboxRoomCodeEl: HTMLElement;
    private readonly sandboxCopyBtn: HTMLButtonElement;
    private readonly sandboxNewRoomBtn: HTMLButtonElement;
    private readonly sandboxJoinInput: HTMLInputElement;
    private readonly sandboxJoinBtn: HTMLButtonElement;
    private homeCopyResetTimer: ReturnType<typeof setTimeout> | null = null;
    private readonly loadoutCard: HTMLElement;
    private readonly loadoutPreview: TankCanvas;
    private readonly loadoutNameEl: HTMLElement;
    private readonly loadoutWarnEl: HTMLElement;
    private readonly loadoutMetaEl: HTMLElement;
    private readonly loadoutPowerEl: HTMLElement;
    private readonly ffaRooms: FfaRooms;
    private readonly unitProgress = el("span", "ah-unit-progress");
    private readonly prevLoadoutBtn: HTMLButtonElement;
    private readonly nextLoadoutBtn: HTMLButtonElement;
    private readonly hangarBtn: HTMLButtonElement;
    private readonly hangarBtnLabelEl: HTMLElement;
    private readonly hangarBtnKeyEl: HTMLElement;
    private readonly status: HTMLElement;
    private readonly panels: ArenaPanels;
    public readonly hangar: HangarOverlay;

    private readonly player: HTMLElement;
    private readonly abilityHud: AbilityHud;
    private readonly effectsBar: EffectsBar;
    private readonly matchHud: MatchHud;
    private readonly sandboxToolbar: SandboxToolbar;
    private readonly damageMeterPanel: DamageMeterPanel;
    private readonly expedition: ExpeditionHud;
    public readonly chat: RoomChat;
    private readonly badges: HTMLElement;
    private readonly pname: HTMLElement;
    private readonly scoreBar: HTMLElement;
    private readonly scoreFill: HTMLElement;
    private readonly scoreLabel: HTMLElement;
    private readonly levelBar: HTMLElement;
    private readonly levelFill: HTMLElement;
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
    private readonly deathNextCanvases = new Map<string, TankCanvas>();
    private deathNextFeedback = "";
    private deathNextTone: "ok" | "bad" | "" = "";
    private prepSyncedThisCountdown = false;

    private readonly wait: HTMLElement;
    private readonly perf: HTMLElement;
    private hudCovered = false;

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
    private lastPlayerKey = 0;
    private lastDpr = 1;
    private homePreviewKey = "";
    private homePreviewBuild: BuildInfoRecord | null = null;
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

        // Homepage top-right language switch (each language labeled in its own script)
        this.langSwitch = el("div", "ah-layer adark ah-lang-switch", {
            role: "group",
            "aria-label": t("lang.label"),
            "data-lang-switch": "true",
        });
        for (const loc of SUPPORTED_LOCALES) {
            const active = loc.code === getLocale();
            const btn = el(
                "button",
                `ab ${active ? "ab-blue" : "ab-gray"} ah-lang-btn`,
                {
                    type: "button",
                    "data-lang": loc.code,
                    "aria-pressed": String(active),
                    lang: loc.code,
                },
                [loc.nativeLabel]
            );
            noFocus(btn);
            btn.addEventListener("click", () => {
                setLocale(loc.code, true);
            });
            this.langButtons.set(loc.code, btn);
            this.langSwitch.append(btn);
        }
        this.langSwitch.inert = true;

        // Lobby
        this.nameInput = el("input", "ah-name", { type: "text", maxlength: 16, "aria-label": t("lobby.nicknameLabel"), enterkeyhint: "go",
            autocomplete: "off", autocapitalize: "none", spellcheck: "false" });
        try { this.nameInput.value = window.localStorage.getItem("name") ?? ""; } catch {}
        this.nameInput.addEventListener("keydown", e => {
            if (e.code === "Enter" && !e.isComposing && e.keyCode !== 229 && !e.repeat) {
                e.preventDefault();
                this.triggerSpawn();
            }
        });
        this.playLabelEl = el("span", "ah-play-label", {}, [t("lobby.play")]);
        this.playBtn = el("button", "ab ab-green ah-play", { type: "button", "aria-label": t("lobby.spawnLabel") },
            [this.playLabelEl]);
        this.playBtn.insertAdjacentHTML("beforeend", ICONS.play);
        noFocus(this.playBtn);
        this.playBtn.addEventListener("click", () => this.triggerSpawn());
        this.modes = el("div", "adark ah-modes", { role: "group", "aria-label": t("lobby.modeGroup") });

        // Home Sandbox private room bar (room code, copy invite link, join code, new room)
        this.sandboxCodeLabelEl = el("span", "ah-sbbar-lbl ol-thin", {}, [t("sandbox.roomCodeLabel")]);
        this.sandboxRoomCodeEl = el("span", "ah-sbbar-code ol-thin", { "data-home-room-code": "" }, [""]);
        this.sandboxCopyBtn = el(
            "button",
            "ab ab-blue ah-sbbar-btn",
            { type: "button", "data-home-action": "copy-invite" },
            [t("sandbox.copyInvite")]
        );
        noFocus(this.sandboxCopyBtn);
        this.sandboxCopyBtn.addEventListener("click", () => void this.handleHomeCopyInvite());

        this.sandboxNewRoomBtn = el(
            "button",
            "ab ab-gray ah-sbbar-btn",
            { type: "button", "data-home-action": "new-room" },
            [t("sandbox.newRoom")]
        );
        noFocus(this.sandboxNewRoomBtn);
        this.sandboxNewRoomBtn.addEventListener("click", () => this.createFreshSandboxRoom());

        this.sandboxCodeRow = el("div", "ah-sbbar-row", {}, [
            this.sandboxCodeLabelEl,
            this.sandboxRoomCodeEl,
            this.sandboxCopyBtn,
            this.sandboxNewRoomBtn,
        ]);

        this.sandboxJoinInput = el("input", "ah-sbbar-input", {
            type: "text",
            maxlength: 6,
            placeholder: t("sandbox.joinPlaceholder"),
            "aria-label": t("sandbox.roomCodeLabel"),
            autocomplete: "off",
            autocapitalize: "characters",
            spellcheck: "false",
        });
        this.sandboxJoinInput.addEventListener("keydown", (e) => {
            if (e.code === "Enter" && !e.isComposing && e.keyCode !== 229 && !e.repeat) {
                e.preventDefault();
                this.handleJoinSandboxRoom();
            }
        });
        this.sandboxJoinBtn = el(
            "button",
            "ab ab-green ah-sbbar-btn",
            { type: "button", "data-home-action": "join-room" },
            [t("sandbox.joinBtn")]
        );
        noFocus(this.sandboxJoinBtn);
        this.sandboxJoinBtn.addEventListener("click", () => this.handleJoinSandboxRoom());

        const joinRow = el("div", "ah-sbbar-join", {}, [this.sandboxJoinInput, this.sandboxJoinBtn]);
        this.sandboxBar = el("div", "adark ah-sandbox-bar", { "data-sandbox-bar": "true" }, [
            this.sandboxCodeRow,
            joinRow,
        ]);
        this.sandboxBar.hidden = true;
        this.ffaRooms = new FfaRooms(this.net, this.loadouts, () => this.updateActiveModeButton());

        // Home current loadout card (docs/plan/06-ui.md)
        this.loadoutPreview = new TankCanvas(this.sprites);
        this.loadoutNameEl = el("span", "ah-lc-name ol");
        this.loadoutWarnEl = el("span", "hg-pill hg-pill-warn ol-thin", {}, [t("home.needsAdjustment")]);
        this.loadoutWarnEl.hidden = true;
        this.loadoutMetaEl = el("div", "ah-lc-meta ol-thin");
        this.loadoutPowerEl = createPowerTag("ah-lc-power");
        this.prevLoadoutBtn = el(
            "button",
            "ab ab-gray ah-lc-nav",
            { type: "button", "aria-label": t("home.prevLoadout"), title: t("home.prevLoadout") },
            ["◀"]
        );
        noFocus(this.prevLoadoutBtn);
        this.prevLoadoutBtn.addEventListener("click", () => this.cycleLoadout(-1));

        this.nextLoadoutBtn = el(
            "button",
            "ab ab-gray ah-lc-nav",
            { type: "button", "aria-label": t("home.nextLoadout"), title: t("home.nextLoadout") },
            ["▶"]
        );
        noFocus(this.nextLoadoutBtn);
        this.nextLoadoutBtn.addEventListener("click", () => this.cycleLoadout(1));

        this.hangarBtnLabelEl = el("span", "ah-lc-hangar-lbl", {}, [t("home.openHangar")]);
        this.hangarBtnKeyEl = el("span", "ah-lc-kbd", {}, [t("home.openHangarKey")]);
        this.hangarBtn = el(
            "button",
            "ab ab-blue ah-lc-hangar",
            { type: "button", "aria-label": `${t("home.openHangar")} (${t("home.openHangarKey")})` },
            [this.hangarBtnLabelEl, this.hangarBtnKeyEl]
        );
        noFocus(this.hangarBtn);
        this.hangarBtn.addEventListener("click", () => this.openHangar());

        this.loadoutCard = el(
            "section",
            "ah-loadout-card",
            { "aria-label": t("home.loadoutCardLabel") },
            [
                el("div", "ah-lc-preview", {}, [this.loadoutPreview.el]),
                el("div", "ah-lc-body", {}, [
                    el("div", "ah-lc-head", {}, [this.loadoutNameEl, this.loadoutWarnEl]),
                    el("div", "ah-lc-line", {}, [this.loadoutMetaEl, this.loadoutPowerEl]),
                    this.unitProgress,
                    el("div", "ah-lc-actions", {}, [this.prevLoadoutBtn, this.nextLoadoutBtn, this.hangarBtn]),
                ]),
            ]
        );

        this.status = el("div", "ah-status ol", { role: "status" });
        const form = el("form", "ah-form", { autocomplete: "off" }, [this.nameInput, this.playBtn]);
        form.addEventListener("submit", e => e.preventDefault());
        this.lobbyCalledEl = el("div", "ah-called ol", {}, [t("lobby.called")]);
        this.lobbyEnterHintEl = el("div", "ah-hint ah-desk ol", {}, [t("lobby.enterHint")]);
        const homeHub = el("div", "ah-home-hub", {}, [this.loadoutCard, createWallet()]);
        this.lobby = el("section", "ah-layer ah-lobby", { "aria-label": "CoreTank" }, [
            el("h1", "ah-title", {}, ["Core", el("b", "", {}, ["Tank"])]),
            this.lobbyCalledEl,
            form,
            this.lobbyEnterHintEl,
            this.modes,
            this.ffaRooms.root,
            this.sandboxBar,
            homeHub,
            this.status,
        ]);

        // Bottom left: skill button + passive mini-circle, with status effects bar above it
        this.abilityHud = new AbilityHud((held) => this.input?.setAbilityButtonHeld(held));
        this.effectsBar = new EffectsBar();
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
            this.input?.setAutoTurretKey(this.prefs.autoTurretKey);
            this.abilityHud.setKeyLabel(formatKeyCode(this.prefs.abilityKey, "F"));
            this.viewW = 0; // re-scale on the next frame
        };
        this.panels = new ArenaPanels(convars, this.prefs, applyPrefs, sourceLink);
        applyPrefs();

        const handleModalOverlayChange = (open: boolean) => {
            const anyOpen =
                open ||
                this.hangar.isOpen ||
                isInventoryOverlayOpen() ||
                isZonePickerOpen() ||
                isSquadOverlayOpen() ||
                isBestiaryOverlayOpen();
            toggleClass(this.root, "has-overlay", anyOpen);
            if (anyOpen) {
                this.panels.close();
                this.lobby.inert = true;
                this.syncLangSwitchVisibility();
                this.panels.setShown(false);
                if (!isInventoryOverlayOpen() || this.screen === "lobby") {
                    this.input?.resetHeld();
                }
            } else {
                const onLobby = this.screen === "lobby";
                this.lobby.inert = !onLobby;
                this.syncLangSwitchVisibility();
                this.panels.setShown(onLobby || this.screen === "death");
            }
            this.syncCoveredHud();
        };
        onInventoryOverlayChange(handleModalOverlayChange);
        onZonePickerChange(handleModalOverlayChange);
        onSquadOverlayChange(handleModalOverlayChange);
        onBestiaryOverlayChange(handleModalOverlayChange);
        // Without waiting for the next frame, which can take a while on a slow device
        onFieldGearChange(() => this.syncCoveredHud());

        this.hangar = new HangarOverlay(this.loadouts, this.sprites, this.palette, {
            isConsoleOpen: this.isConsoleOpen,
            isSandboxAlive: () => this.screen === "game" && this.net.state.serverGamemode === "sandbox",
            onTestDrive: (loadout) => this.startSandboxTestDrive(loadout),
            onSandboxHotSwap: (loadout) => {
                if (this.net.state.isAlive() && this.net.state.serverGamemode === "sandbox") {
                    this.net.sendSetLoadout(loadout);
                }
            },
            onOpenChange: (open) => {
                const anyOpen = open || this.isAnyFullscreenOverlayOpen();
                toggleClass(this.root, "has-overlay", anyOpen);
                if (anyOpen) {
                    this.panels.close();
                    this.lobby.inert = true;
                    this.syncLangSwitchVisibility();
                    this.panels.setShown(false);
                    this.input?.resetHeld();
                } else {
                    const onLobby = this.screen === "lobby";
                    this.lobby.inert = !onLobby;
                    this.syncLangSwitchVisibility();
                    this.panels.setShown(onLobby || this.screen === "death");
                }
            },
        });

        // Bottom center
        this.badges = el("div", "ah-badges");
        this.pname = el("div", "ah-pname ol");
        this.scoreFill = el("i");
        this.scoreLabel = el("span", "ol");
        this.scoreBar = el("div", "ah-bar ah-score", {}, [this.scoreFill, this.scoreLabel]);
        this.levelFill = el("i");
        this.levelLabel = el("span", "ol");
        this.levelBar = el("div", "ah-bar ah-level", {}, [this.levelFill, this.levelLabel]);
        this.player = el("div", "ah-layer ah-player", {}, [this.badges, this.pname, this.scoreBar, this.levelBar]);

        // Top right
        const mapCanvas = el("canvas", "", { "aria-hidden": "true" });
        this.mapCtx = mapCanvas.getContext("2d")!;
        this.mapBox = el("div", "ah-map", {}, [mapCanvas]);
        this.players = el("div", "ah-players ol");
        this.boardHeadEl = el("div", "ah-board-head ol", {}, [t("hud.scoreboard")]);
        this.boardList = el("ol");
        this.board = el("section", "ah-board", { "aria-label": t("hud.scoreboard") }, [this.boardHeadEl, this.boardList]);
        this.damageMeterPanel = new DamageMeterPanel(this.net);
        this.chat = new RoomChat(this.net, () => this.input?.resetHeld());
        this.tr = el("div", "ah-tr", {}, [this.mapBox, this.players, this.board, this.damageMeterPanel.root]);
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
        this.deathNextPanel = el("section", "adark ah-death-next", { "aria-label": t("death.nextLoadoutTitle") }, [
            el("div", "ah-death-next-head", {}, [
                this.deathNextTitleEl,
                this.deathNextStatus,
            ]),
            this.deathNextList,
        ]);
        this.death = el("section", "ah-layer ah-death", { "aria-label": t("death.ariaLabel") }, [
            this.killerLabel, this.killer,
            el("div", "adark ah-death-card", {}, [
                el("dl", "ah-death-stats", {}, this.deathLabels.flatMap((labelEl, i) => [labelEl, this.deathValues[i]])),
                el("div", "ah-death-tank", {}, [this.deathTank.el, this.deathTankName]),
            ]),
            this.deathNextPanel,
            deathActions,
            this.deathHint,
        ]);

        this.loadouts.subscribe(() => {
            this.unitProgress.replaceChildren(...progressFor(this.loadouts.getSelectedLoadout()?.unit));
            if (this.screen === "death") {
                this.renderDeathNextLoadouts(this.lastDpr);
            } else if (this.screen === "prep") {
                this.matchHud.refreshPrepLoadouts(this.lastDpr);
            } else if (this.screen === "lobby") {
                const selectedRec = this.loadouts.getSelectedRecord();
                if (!selectedRec?.needsAdjustment && this.net.state.lastLoadoutError) {
                    this.net.state.lastLoadoutError = "";
                }
            }
        });

        this.wait = el("div", "ah-layer ah-wait ol");

        this.perf = el("div", "ah-perf");
        this.perf.hidden = true;

        for (const layer of [this.lobby, this.death]) layer.inert = true;
        this.root.append(this.frostVignette, this.blindVignette, this.blindBanner, this.lockBanner, this.scrim, this.wait, this.tr, this.matchHud.barRoot, this.toasts,
            this.sandboxToolbar.root, this.effectsBar.root, this.abilityHud.root, this.player,
            this.lobby, this.langSwitch, this.death, this.matchHud.prepRoot, this.matchHud.resultRoot, this.chat.root,
            this.panels.menu, this.panels.modal, this.hangar.root, this.perf);
        this.expedition = new ExpeditionHud(this.net, () => this.chat.isOpen || this.isConsoleOpen(), this.mapBox);
        this.root.append(this.expedition.root);
        stage.append(this.root);

        if (typeof ResizeObserver !== "undefined") {
            new ResizeObserver(() => this.measureTopRight()).observe(this.tr);
            // The bar wraps on phones; chat log, toasts and warnings start below it
            const { barRoot } = this.matchHud;
            new ResizeObserver(() => setStyle(this.root, "--match-bar-h", `${barRoot.offsetHeight}px`)).observe(barRoot);
        }
        onLocaleChange(() => this.applyLocale());
    }

    /** Hides every HUD part that an open in-game panel would cut through or cover. */
    private syncCoveredHud(): void {
        const open =
            this.screen === "game" && (isInventoryOverlayOpen() || isFieldGearOpen() || isBestiaryOverlayOpen());
        if (!open && !this.hudCovered) return;
        this.hudCovered = open;
        const panel = open ? this.root.querySelector(".inv-overlay > .inv-shell, .fg-host > .ap") : null;
        const cover = panel?.getBoundingClientRect();
        const parts = [
            ...this.expedition.parts,
            ...this.chat.parts,
            this.player,
            this.abilityHud.root,
            this.effectsBar.root,
            this.mapBox,
            this.players,
            this.board,
            this.perf,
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

    private isAnyFullscreenOverlayOpen(): boolean {
        return (
            this.hangar.isOpen ||
            isInventoryOverlayOpen() ||
            isZonePickerOpen() ||
            isSquadOverlayOpen() ||
            isBestiaryOverlayOpen()
        );
    }

    private syncLangSwitchVisibility(): void {
        const show = this.screen === "lobby" && !this.isAnyFullscreenOverlayOpen();
        toggleClass(this.langSwitch, "is-on", show);
        this.langSwitch.inert = !show;
    }

    public applyLocale(): void {
        const activeLocale = getLocale();
        this.langSwitch.setAttribute("aria-label", t("lang.label"));
        for (const [code, btn] of this.langButtons) {
            const active = code === activeLocale;
            btn.setAttribute("aria-pressed", String(active));
            btn.className = `ab ${active ? "ab-blue" : "ab-gray"} ah-lang-btn`;
        }

        setText(this.blindTitleEl, t("vision.blinded"));
        setText(this.blindSubEl, t("vision.blindHint"));
        setText(this.lockTitleEl, t("vision.lockWarn"));
        setText(this.lockSubEl, t("vision.lockWarnHint"));

        this.nameInput.setAttribute("aria-label", t("lobby.nicknameLabel"));
        setText(this.playLabelEl, t("lobby.play"));
        this.playBtn.setAttribute("aria-label", t("lobby.spawnLabel"));
        this.modes.setAttribute("aria-label", t("lobby.modeGroup"));
        setText(this.lobbyCalledEl, t("lobby.called"));
        setText(this.lobbyEnterHintEl, t("lobby.enterHint"));

        setText(this.sandboxCodeLabelEl, t("sandbox.roomCodeLabel"));
        setText(this.sandboxCopyBtn, this.homeCopyResetTimer !== null ? t("sandbox.copiedInvite") : t("sandbox.copyInvite"));
        setText(this.sandboxNewRoomBtn, t("sandbox.newRoom"));
        this.sandboxJoinInput.placeholder = t("sandbox.joinPlaceholder");
        this.sandboxJoinInput.setAttribute("aria-label", t("sandbox.roomCodeLabel"));
        setText(this.sandboxJoinBtn, t("sandbox.joinBtn"));

        renderWallet();
        refreshInventoryOverlayLocale();
        refreshZonePickerLocale();
        refreshSquadOverlayLocale();
        refreshBestiaryOverlayLocale();
        refreshFieldGearLocale();
        this.expedition.applyLocale();
        this.loadoutCard.setAttribute("aria-label", t("home.loadoutCardLabel"));
        this.unitProgress.replaceChildren(...progressFor(this.loadouts.getSelectedLoadout()?.unit));
        setText(this.loadoutWarnEl, t("home.needsAdjustment"));
        this.prevLoadoutBtn.setAttribute("aria-label", t("home.prevLoadout"));
        this.prevLoadoutBtn.title = t("home.prevLoadout");
        this.nextLoadoutBtn.setAttribute("aria-label", t("home.nextLoadout"));
        this.nextLoadoutBtn.title = t("home.nextLoadout");
        setText(this.hangarBtnLabelEl, t("home.openHangar"));
        setText(this.hangarBtnKeyEl, t("home.openHangarKey"));
        this.hangarBtn.setAttribute("aria-label", `${t("home.openHangar")} (${t("home.openHangarKey")})`);

        setText(this.boardHeadEl, t("hud.scoreboard"));
        this.board.setAttribute("aria-label", t("hud.scoreboard"));
        this.badges.dataset.key = "";

        this.death.setAttribute("aria-label", t("death.ariaLabel"));
        setText(this.deathLabels[0], t("death.score"));
        setText(this.deathLabels[1], t("death.level"));
        setText(this.deathLabels[2], t("death.timeAlive"));
        setText(this.respawnHereBtn, t("death.respawnInPlace"));
        setText(this.deathNextTitleEl, t("death.nextLoadoutTitle"));
        this.deathNextList.setAttribute("aria-label", t("death.nextLoadoutTitle"));
        this.deathNextPanel.setAttribute("aria-label", t("death.nextLoadoutTitle"));
        if (this.deathSummary) {
            setText(this.killerLabel, this.deathSummary.killer ? t("death.killedBy") : t("death.youDied"));
            setText(this.killer, formatKillerName(this.deathSummary.killer));
            this.renderDeathNextLoadouts(this.lastDpr);
        }

        this.refreshServerButtons();
        this.panels.applyLocale();
        this.hangar.applyLocale();
        this.abilityHud.applyLocale();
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
            this.hangar.isOpen ||
            this.panels.isOpen ||
            isInventoryOverlayOpen() ||
            isZonePickerOpen() ||
            isSquadOverlayOpen() ||
            isBestiaryOverlayOpen() ||
            isFieldEditorOpen()
        );
    }

    public openHangar(): void {
        const canOpen =
            this.screen === "lobby" ||
            (this.screen === "game" && this.net.state.serverGamemode === "sandbox");
        if (!canOpen || this.hangar.isOpen) return;
        this.loadouts.syncMode(this.net.currentGamemode !== "sandbox");
        this.hangar.open(this.lastDpr);
    }

    private clearUrlRoomQuery(): void {
        if (typeof window === "undefined") return;
        try {
            const url = new URL(window.location.href);
            if (url.searchParams.has("room")) {
                url.searchParams.delete("room");
                window.history.replaceState(null, "", url.toString());
            }
        } catch {}
    }

    private createFreshSandboxRoom(): void {
        this.clearUrlRoomQuery();
        this.sandboxJoinInput.value = "";
        this.net.connect("sandbox", "");
        this.updateActiveModeButton();
    }

    private handleJoinSandboxRoom(): void {
        const code = normalizeSandboxRoomCode(this.sandboxJoinInput.value);
        if (!code) return;
        this.sandboxJoinInput.blur();
        this.net.connect("sandbox", code);
        this.updateActiveModeButton();
    }

    private async handleHomeCopyInvite(): Promise<void> {
        const url = this.net.buildSandboxInviteUrl();
        if (!url) return;
        await copyTextWithFallback(url);
        setText(this.sandboxCopyBtn, t("sandbox.copiedInvite"));
        if (this.homeCopyResetTimer !== null) clearTimeout(this.homeCopyResetTimer);
        this.homeCopyResetTimer = globalThis.setTimeout(() => {
            this.homeCopyResetTimer = null;
            setText(this.sandboxCopyBtn, t("sandbox.copyInvite"));
        }, 1800);
    }

    private startSandboxTestDrive(loadout: CompactLoadout): void {
        this.hangar.closeNow();
        if (this.net.state.isAlive() && this.net.state.serverGamemode === "sandbox") {
            this.net.sendSetLoadout(loadout);
            return;
        }
        this.pendingTestDriveLoadout = loadout;
        this.clearUrlRoomQuery();
        this.net.connect("sandbox", "");
        this.updateActiveModeButton();
    }

    public closeHangar(): void {
        this.hangar.requestClose();
    }

    public cycleLoadout(delta: -1 | 1): void {
        if (this.screen !== "lobby" || this.hangar.isOpen) return;
        this.net.state.lastLoadoutError = "";
        void this.loadouts.cycleSelected(delta);
    }

    public get continueReady(): boolean {
        return this.deathOpen;
    }

    public triggerSpawn(overrideName?: string): void {
        const state = this.net.state;
        const matchPhase = state.match?.phase;
        if (
            this.hangar.isOpen ||
            !state.accepted ||
            state.isAlive() ||
            state.isShowingDeathScreen() ||
            state.isWaitingStart() ||
            matchPhase === MatchPhase.Countdown ||
            matchPhase === MatchPhase.Result
        ) {
            return;
        }
        const spawnLoadout = this.loadouts.getSpawnLoadout();
        const selected = this.loadouts.getSelectedRecord();
        if (this.loadouts.owned && !selected) {
            state.lastLoadoutError = t("hangar.ownedRequired");
            return;
        }
        const validation = this.loadouts.validate(spawnLoadout, selected?.loadout.unit);
        if (!validation.valid) {
            const reason = formatValidationError(validation.errors[0]);
            state.lastLoadoutError = t("loadout.invalidSpawnHint", { reason });
            return;
        }
        const name = (overrideName !== undefined ? overrideName : this.nameInput.value).slice(0, 16);
        try { window.localStorage.setItem("name", name); } catch {}
        this.nameInput.blur();
        this.net.sendSpawn(name, this.loadouts.owned ? selected!.loadout.id : spawnLoadout);
    }

    public refreshServerButtons(): void {
        const modes = [...this.modeButtons.keys()];
        if (this.net.servers.length === this.modeButtons.size && this.net.servers.every((s, i) =>
            modes[i] === s.gamemode && this.modeButtons.get(s.gamemode)?.getAttribute("aria-label") === modeLabel(s.gamemode, s.name))) return;
        for (const btn of this.modeButtons.values()) btn.remove();
        this.modeButtons.clear();
        this.net.servers.forEach((s, i) => {
            const label = modeLabel(s.gamemode, s.name);
            const btn = el("button", "ab ah-mode", { type: "button", "aria-label": label, "data-mode": s.gamemode }, [label]);
            paint(btn, MODE_COLORS[i % MODE_COLORS.length]);
            btn.disabled = !this.menuInteractive;
            noFocus(btn);
            btn.addEventListener("click", () => {
                if (s.gamemode === "expedition/fields") {
                    openZonePicker({
                        readZoneCounts: () => this.net.readZoneCounts(),
                        currentGamemode: this.net.currentGamemode,
                        selectedUnitId: this.loadouts.getSelectedLoadout()?.unit ?? null,
                        onSelect: (zoneId) => {
                            this.net.connect(`expedition/${zoneId}`, "");
                            this.updateActiveModeButton();
                        },
                    });
                    return;
                }
                const mode = s.gamemode === "ffa" ? this.ffaRooms.target : s.gamemode;
                if (this.net.currentGamemode !== mode || this.net.status === "disconnected") {
                    if (mode === "sandbox") {
                        this.clearUrlRoomQuery();
                    }
                    this.net.connect(mode, "");
                    this.updateActiveModeButton();
                }
            });
            this.modes.append(btn);
            this.modeButtons.set(s.gamemode, btn);
        });
        this.updateActiveModeButton();
    }

    public updateActiveModeButton(): void {
        for (const [mode, btn] of this.modeButtons) {
            const active =
                mode === this.net.currentGamemode ||
                (mode === "ffa" && isFfaMode(this.net.currentGamemode)) ||
                (mode === "expedition/fields" && this.net.currentGamemode.startsWith("expedition/"));
            btn.setAttribute("aria-pressed", String(active));
        }
    }

    public onPointerMove(_x: number, _y: number): void {}

    /** Menu items are DOM elements above the canvas, so a press that reaches the canvas never hits one. */
    public onPointerDown(_x: number, _y: number, _button: number): boolean {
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
        else target?.click();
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
            this.triggerSpawn();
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
            if (!this.players.hidden && this.players.offsetHeight > 0) {
                bottom = Math.max(bottom, this.tr.offsetTop + this.players.offsetTop + this.players.offsetHeight);
            }
            this.renderer.setLeaderArrowAvoidTopRight(left, bottom);
        } else {
            this.renderer.setLeaderArrowAvoidTopRight(0, 0);
        }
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
        const menu = screen === "lobby" || screen === "death" || screen === "prep" || screen === "result";
        toggleClass(this.scrim, "is-on", menu);
        toggleClass(this.lobby, "is-on", screen === "lobby");
        const anyModal = this.isAnyFullscreenOverlayOpen();
        toggleClass(this.root, "has-overlay", anyModal);
        this.lobby.inert = screen !== "lobby" || anyModal;
        this.syncLangSwitchVisibility();
        toggleClass(this.player, "is-on", screen === "game");
        toggleClass(this.wait, "is-on", screen === "wait");
        this.panels.setShown(menu && !anyModal);
        if (screen !== "lobby" && document.activeElement === this.nameInput) this.nameInput.blur();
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
    }

    public render(_ctx: CanvasRenderingContext2D, state: WorldState, viewW: number, viewH: number, dpr: number,
        now: number, dtSec: number): void {
        const alive = state.isAlive();
        const zoneUnit = state.zone?.unit;
        if (!alive && zoneUnit && zoneUnit !== this.adoptedUnit) {
            this.adoptedUnit = zoneUnit;
            adoptUnit(zoneUnit);
        }
        this.loadouts.syncMode(this.net.currentGamemode !== "sandbox");
        const matchUi = this.matchHud.update(state, now, dpr);
        const deathScreen = !matchUi.showPrep && !matchUi.showResult && state.isShowingDeathScreen();
        const waiting = !matchUi.showPrep && !matchUi.showResult && state.isWaitingStart();
        const lobby = !matchUi.showPrep && !matchUi.showResult && !alive && !deathScreen && !waiting;
        this.layout(viewW, viewH);
        const nextScreen: Screen = matchUi.showResult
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
        this.expedition.update(alive, now);
        this.activeLoadout.update(alive);
        toggleClass(this.root, "has-match-bar", matchUi.barVisible);

        if (matchUi.showPrep) {
            if (!this.prepSyncedThisCountdown && state.accepted) {
                this.prepSyncedThisCountdown = true;
                const selected = this.loadouts.getSelectedRecord();
                if (selected && !selected.needsAdjustment) {
                    const name = this.nameInput.value.slice(0, 16);
                    this.net.sendSpawn(name, selected.loadout.id);
                }
            }
        } else {
            this.prepSyncedThisCountdown = false;
        }

        this.lastDpr = dpr;
        this.hangar.updateDpr(dpr);

        const menuInteractive = lobby || deathScreen;
        if (menuInteractive !== this.menuInteractive) {
            this.menuInteractive = menuInteractive;
            for (const btn of this.modeButtons.values()) btn.disabled = !menuInteractive;
        }
        state.pruneNotifications(now);

        // Pending Hangar "试驾（沙盒）" auto-spawn once the newly created Sandbox room completes handshake
        if (this.pendingTestDriveLoadout) {
            if (this.net.status === "disconnected") {
                this.pendingTestDriveLoadout = null;
            } else if (state.accepted && state.serverGamemode === "sandbox" && !alive) {
                const tdLoadout = this.pendingTestDriveLoadout;
                this.pendingTestDriveLoadout = null;
                const name = this.nameInput.value.slice(0, 16);
                try { window.localStorage.setItem("name", name); } catch {}
                this.net.sendSpawn(name, tdLoadout);
            }
        }

        if (lobby) this.updateLobby(state, dpr, now);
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
            !this.hangar.isOpen &&
            !isInventoryOverlayOpen() &&
            !isZonePickerOpen() &&
            !isSquadOverlayOpen() &&
            !isBestiaryOverlayOpen();
        this.chat.update(chatAllowed, now, this.touchQuery.matches);
        this.renderer.config.chatBubbles = !this.chat.root.hidden && this.prefs.chatBubbles;
        this.abilityHud.update(state, alive, now);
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
        this.syncCoveredHud();
    }

    private resolveHomePreviewBuild(loadout: CompactLoadout | Loadout): BuildInfoRecord {
        const key = `${"id" in loadout ? loadout.id : "tpl"}|${"updatedAt" in loadout ? loadout.updatedAt : 0}|${loadout.core}|${JSON.stringify(loadout.weapons)}`;
        if (key !== this.homePreviewKey || !this.homePreviewBuild) {
            this.homePreviewKey = key;
            this.homePreviewBuild = loadoutToPreviewBuild(loadout, -900);
        }
        return this.homePreviewBuild;
    }

    private updateLobby(state: WorldState, dpr: number, now: number): void {
        const ready = state.accepted && this.net.status === "connected";
        if (this.playBtn.disabled === ready) this.playBtn.disabled = !ready;
        let text = "", tone = "ok";
        if (this.net.status === "disconnected") { text = this.net.statusDetail || t("net.disconnected"); tone = "bad"; }
        else if (!state.accepted) { text = t("net.connecting"); tone = "wait"; }
        else if (state.lastLoadoutError) { text = state.lastLoadoutError; tone = "bad"; }
        else if (state.globalPlayerCount === 1) text = t("lobby.playerOnline");
        else if (state.globalPlayerCount > 0) text = t("lobby.playersOnline", { count: state.globalPlayerCount });
        setText(this.status, text);
        if (this.status.dataset.tone !== tone) this.status.dataset.tone = tone;

        this.ffaRooms.update(now);

        // Sandbox room code & invite link bar on lobby
        const isSandboxMode = this.net.currentGamemode === "sandbox";
        this.sandboxBar.hidden = !isSandboxMode;
        if (isSandboxMode) {
            const roomCode = this.net.getSandboxRoomCode();
            this.sandboxCodeRow.hidden = !roomCode;
            if (roomCode) {
                this.sandboxRoomCodeEl.dataset.homeRoomCode = roomCode;
                setText(this.sandboxRoomCodeEl, roomCode);
                this.sandboxCopyBtn.disabled = false;
            } else {
                this.sandboxRoomCodeEl.dataset.homeRoomCode = "";
                this.sandboxCopyBtn.disabled = true;
            }
        }

        // Current loadout card
        const selectedRec = this.loadouts.getSelectedRecord();
        const savedCount = this.loadouts.getRecords().length;
        const canCycle = savedCount > 1 && this.menuInteractive && !this.hangar.isOpen;
        this.prevLoadoutBtn.disabled = !canCycle;
        this.nextLoadoutBtn.disabled = !canCycle;

        const displayLoadout: CompactLoadout | Loadout = selectedRec?.loadout ?? this.loadouts.getSpawnLoadout();
        const core = CORE_BY_ID[displayLoadout.core];
        const used = loadoutFP(displayLoadout.weapons);
        this.loadoutCard.style.setProperty("--rarity", RARITIES[Math.max(-1, ...displayLoadout.weapons.map(w => w.rarity))]?.color ?? "");
        const cap = selectedRec ? this.loadouts.cap(selectedRec.loadout) : 0;

        setText(this.loadoutNameEl, selectedRec ? selectedRec.loadout.name : t("home.emptyLoadoutTitle"));
        setShown(this.loadoutWarnEl, Boolean(selectedRec?.needsAdjustment));
        toggleClass(this.loadoutCard, "is-invalid", Boolean(selectedRec?.needsAdjustment));
        setText(
            this.loadoutMetaEl,
            selectedRec
                ? t("home.loadoutMeta", { core: core ? localizeText(core.name) : displayLoadout.core, used, cap })
                : t(this.loadouts.owned ? "hangar.ownedRequired" : "home.emptyLoadoutHint")
        );

        setPower(this.loadoutPowerEl, selectedRec && this.loadouts.power(selectedRec.loadout.weapons, selectedRec.loadout.unit));

        const previewSize = Math.max(48, Math.round(4.9 * this.unitPx));
        const angle = this.reducedMotion ? -Math.PI / 6 : now * 0.00075;
        this.loadoutPreview.draw(
            this.resolveHomePreviewBuild(displayLoadout),
            this.palette,
            previewSize,
            dpr,
            0.38 * (this.unitPx / 18),
            angle,
            0.5,
            true
        );
    }

    private updatePlayer(state: WorldState, alive: boolean, dtSec: number, now: number): void {
        const cam = state.camera;
        if (!alive || !cam) return;
        const player = state.getPlayer();
        const playerKey = player?.key ?? 0;
        if (playerKey !== this.lastPlayerKey) {
            this.lastPlayerKey = playerKey;
            this.lastLevel = cam.level;
            this.displayScore = cam.cameraScore;
        }
        setText(this.pname, player?.name || "");
        setShown(this.pname, !!player?.name);

        const dtMs = Math.min(1000, Math.max(0, dtSec * 1000));
        const smooth = 1 - Math.pow(0.9, dtMs / (1000 / 60));
        const zone = state.zone;
        if (zone) {
            // Expedition bottom-center Level & XP bar: diep-style, clean single bar ("Lv 12 Tick · XP 180/250")
            const unit = zone.unit;
            const maxXp = LEVELS[unit.level - 1]?.xp ?? 0;
            const target = maxXp > 0 ? Math.max(0, Math.min(1, unit.xp / maxXp)) : 1;
            if (Math.abs(target - this.displayLevel) > 0.6) this.displayLevel = target;
            else this.displayLevel += (target - this.displayLevel) * smooth;
            const coreName = CORE_BY_ID[unit.core] ? localizeText(CORE_BY_ID[unit.core].name) : unit.core;
            const xpStr = maxXp > 0 ? t("zone.xpDetail", { cur: unit.xp, max: maxXp }) : t("zone.xpMax");
            this.scoreBar.hidden = true;
            setStyle(this.levelFill, "transform", `scaleX(${Math.max(0, Math.min(1, this.displayLevel)).toFixed(4)})`);
            setText(this.levelLabel, `${t("zone.xpLabel", { level: unit.level, core: coreName })} · ${xpStr}`);
            setStyle(this.levelFill, "--c", this.palette.xpBarColor);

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
            const target = cam.levelbarMax > 0 ? Math.max(0, Math.min(1, cam.levelbarProgress / cam.levelbarMax)) : 1;
            if (Math.abs(target - this.displayLevel) > 0.6) this.displayLevel = target;
            else this.displayLevel += (target - this.displayLevel) * smooth;
            if (Math.abs(cam.cameraScore - this.displayScore) > 50000 || cam.cameraScore < this.displayScore) this.displayScore = cam.cameraScore;
            else this.displayScore += (cam.cameraScore - this.displayScore) * smooth;

            setStyle(this.levelFill, "transform", `scaleX(${Math.max(0, Math.min(1, this.displayLevel)).toFixed(4)})`);
            setText(this.levelLabel, t("hud.levelTank", { level: cam.level, tank: this.net.getTankDisplayName(cam.tank, cam.tankOverride) }));
            setText(this.scoreLabel, t("hud.score", { score: formatNumber(Math.round(this.displayScore)) }));
            setStyle(this.levelFill, "--c", this.palette.xpBarColor);
            setStyle(this.scoreFill, "--c", this.palette.scoreBarColor);

            if (cam.level > this.lastLevel && !this.reducedMotion) {
                this.levelBar.classList.remove("is-up");
                void this.levelBar.offsetWidth;
                this.levelBar.classList.add("is-up");
                this.levelUpUntil = now + 700;
            } else if (this.levelUpUntil && now > this.levelUpUntil) {
                this.levelUpUntil = 0;
                this.levelBar.classList.remove("is-up");
            }
            this.lastLevel = cam.level;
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
        toggleClass(this.mapBox, "is-zone-map", isZoneMap);
        if (box) {
            if (isZoneMap) {
                const mapW = Math.round((this.compact ? 9.2 : 13.4) * this.unitPx);
                const mapH = Math.round(mapW * 0.42);
                this.renderer.drawMinimapView(this.mapCtx, state, mapW, dpr, this.palette.background, mapH);
            } else {
                this.renderer.drawMinimapView(this.mapCtx, state, Math.round((this.compact ? 7 : 9.4) * this.unitPx), dpr, this.palette.background);
            }
        }

        if (rows > 0 && arena) {
            while (this.boardRows.length < rows) {
                const fill = el("i"), icon = new TankCanvas(this.sprites), power = createPowerTag("ah-board-power");
                const before = el("b"), name = el("b", "ah-board-name"), after = el("b");
                const li = el("li", "", {}, [fill, power, el("span", "ol", {}, [before, name, after]), icon.el]);
                this.boardList.append(li);
                this.boardRows.push({ li, fill, power, before, name, after, icon });
                changed = true;
            }
            const max = arena.scoreboardScores[0];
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
                const fillHex = this.palette.get(sbColor).fill;
                setStyle(row.li, "--c", fillHex);
                setStyle(row.fill, "--c", fillHex);
                setStyle(row.fill, "transform", `scaleX(${ratio.toFixed(4)})`);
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
                item.id !== SERVER_NOTIFICATION_IDS.CHAT_MUTED && item.id !== SERVER_NOTIFICATION_IDS.CHAT_MUTE_RESULT))) continue;
            if (shown >= (this.compact ? MAX_TOASTS_COMPACT : MAX_TOASTS)) break;
            const t = Math.max(0, Math.min(1, (now - item.createdAt) / NOTIFICATION_FADE_MS, (item.expiresAt - now) / NOTIFICATION_FADE_MS));
            if (t <= 0) continue;
            live.add(item);
            let node = this.toastEls.get(item);
            if (!node) {
                node = el("div", "ah-toast ol", {}, [item.text]);
                const c = item.color >>> 0;
                setStyle(node, "--c", `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},.55)`);
                this.toastEls.set(item, node);
            }
            if (this.toasts.children[shown] !== node) this.toasts.insertBefore(node, this.toasts.children[shown] ?? null);
            shown++;
            const alpha = t * t * (3 - 2 * t);
            setStyle(node, "opacity", alpha >= 1 ? "1" : alpha.toFixed(3));
            setStyle(node, "transform", reduced || alpha >= 1 ? "none" : `translateY(${((alpha - 1) * .6).toFixed(3)}em) scale(${(.85 + .15 * alpha).toFixed(3)})`);
        }
        for (const [item, node] of this.toastEls) {
            if (live.has(item)) continue;
            node.remove();
            this.toastEls.delete(item);
        }
    }

    private getDeathNextCanvas(id: string): TankCanvas {
        let tc = this.deathNextCanvases.get(id);
        if (!tc) {
            tc = new TankCanvas(this.sprites);
            tc.el.className = "ah-dn-icon";
            this.deathNextCanvases.set(id, tc);
        }
        return tc;
    }

    private renderDeathNextLoadouts(dpr: number): void {
        const records = this.loadouts.getRecords();
        const selectedId = this.loadouts.getSelectedId();

        const validIds = new Set(records.map((r) => r.loadout.id));
        for (const id of this.deathNextCanvases.keys()) {
            if (!validIds.has(id)) this.deathNextCanvases.delete(id);
        }

        if (records.length === 0) {
            this.deathNextList.replaceChildren(el("div", "ah-death-next-empty ol-thin", {}, [t("death.nextLoadoutEmpty")]));
            return;
        }

        const selfTeam = this.net.state.match?.selfTeam;
        const bodyColor =
            selfTeam === MatchTeam.Blue
                ? ColorId.TeamBlue
                : selfTeam === MatchTeam.Red
                  ? ColorId.TeamRed
                  : ColorId.Tank;

        const items = records.map((rec, idx) => {
            const { loadout, needsAdjustment } = rec;
            const core = CORE_BY_ID[loadout.core];
            const fp = loadoutFP(loadout.weapons);
            const cap = this.loadouts.cap(loadout);
            const fpOver = cap > 0 && fp > cap;
            const isActive = loadout.id === selectedId;
            const mini = this.getDeathNextCanvas(loadout.id);
            mini.draw(
                loadoutToPreviewBuild(loadout, -6000 - idx),
                this.palette,
                34,
                dpr,
                0.21,
                0,
                0.5,
                true,
                34,
                bodyColor
            );

            const badges: HTMLElement[] = [];
            if (isActive) badges.push(el("span", "hg-pill hg-pill-active ol-thin", {}, [t("hangar.badgeCurrent")]));
            if (needsAdjustment) {
                badges.push(el("span", "hg-pill hg-pill-warn ol-thin", {}, [t("hangar.badgeNeedsAdjustment")]));
            }

            const btn = el(
                "button",
                `ah-dn-item${isActive ? " is-active" : ""}${needsAdjustment ? " is-invalid" : ""}`,
                {
                    type: "button",
                    role: "option",
                    "aria-selected": String(isActive),
                    "aria-disabled": String(needsAdjustment),
                    "data-loadout-id": loadout.id,
                    title: needsAdjustment ? t("death.nextLoadoutInvalidHint", { name: loadout.name }) : loadout.name,
                },
                [
                    mini.el,
                    el("span", "ah-dn-info", {}, [
                        el("span", "ah-dn-head", {}, [
                            el("span", "ah-dn-name ol-thin", {}, [loadout.name]),
                            ...(badges.length ? [el("span", "ah-dn-badges", {}, badges)] : []),
                        ]),
                        ...progressFor(loadout.unit),
                        el("span", "ah-dn-line", {}, [
                            el("span", `ah-dn-meta ol-thin${fpOver ? " is-over" : ""}`, {}, [
                                t("home.loadoutMeta", { core: core ? localizeText(core.name) : loadout.core, used: fp, cap }),
                            ]),
                            ...powerTag(this.loadouts.power(loadout.weapons, loadout.unit)),
                        ]),
                    ]),
                ]
            );
            noFocus(btn);
            btn.addEventListener("click", () => void this.handleDeathSelectLoadout(loadout.id));
            return btn;
        });
        this.deathNextList.replaceChildren(...items);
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
        if (res.ok) this.renderDeathNextLoadouts(this.lastDpr);
        this.syncDeathNextStatus(this.net.state);
    }

    private syncDeathNextStatus(state: WorldState): void {
        const text = state.lastLoadoutError || this.deathNextFeedback;
        const tone = state.lastLoadoutError ? "bad" : this.deathNextTone;
        setText(this.deathNextStatus, text);
        if (this.deathNextStatus.dataset.tone !== tone) this.deathNextStatus.dataset.tone = tone;
    }

    private updateDeath(state: WorldState, deathScreen: boolean, now: number, dpr: number): void {
        const cam = state.camera;
        if (!deathScreen || !cam) {
            this.deathSince = undefined;
            this.deathSummary = null;
            this.deathNextFeedback = "";
            this.deathNextTone = "";
            if (this.deathOpen) {
                this.deathOpen = false;
                toggleClass(this.death, "is-on", false);
                this.death.inert = true;
            }
            return;
        }
        this.deathSince ??= now;
        const tank = this.net.getTankPreview(cam.tank);
        if (this.deathSummary?.tick !== cam.deathTick || (this.deathSummary.tank === null && tank !== null)) {
            const s = this.deathSummary = {
                tick: cam.deathTick,
                tank,
                name: this.net.getTankDisplayName(cam.tank, cam.tankOverride),
                killer: cam.killedBy,
                score: formatNumber(cam.cameraScore),
                level: String(cam.level),
                time: formatDuration(cam.deathTick - cam.spawnTick),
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
            this.renderDeathNextLoadouts(dpr);
        }
        this.syncDeathNextStatus(state);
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
            setText(this.continueBtn, t("death.continue"));
            setText(this.deathHint, t("death.enterHint"));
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
        setShown(this.perf, on);
        if (!on) return;
        const p = this.renderer.perf;
        const zone = resolveZoneId(state.serverGamemode) !== null;
        const small = viewW < 760 || this.viewH <= 520;
        // In a zone the line shares the top edge with the Boss bar, so narrow windows get the short form too
        const compact = small || (zone && viewW < 1180);
        const fps = `${p.fps.toFixed(1)} FPS`;
        const text = !config.showPerf ? fps : compact
            ? `${fps} · ${this.net.pingMs}ms · R${p.renderMs.toFixed(1)}ms · D${state.lastDecodeUs.toFixed(0)}µs · ${p.visibleEntities}/${p.totalEntities}`
            : `${fps} · ${this.net.pingMs} ms · render ${p.renderMs.toFixed(2)} ms · decode ${state.lastDecodeUs.toFixed(0)} µs · ent ${p.visibleEntities}/${p.totalEntities}`;
        setText(this.perf, text);
        // On phones the top corners belong to the console button, zone title and minimap: the line runs above them
        const strip = viewW <= 600;
        toggleClass(this.perf, "is-strip", strip);
        setStyle(this.perf, "--perf-left", small && !zone && !strip ? "8px" : `${Math.round(this.perfLeftOffset)}px`);
        setStyle(this.perf, "top", strip ? "3px" : small && !zone ? "40px" : "10px");
    }
}
import { progressFor } from "../../hangar/progression";
