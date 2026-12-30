import { encodeShareCode, type IssueContext } from "../../shared/src";
import { errorText, initializeAccount, submitIssue } from "./account";
import { LoadoutStore } from "./hangar/store";
import {
    ensureSandboxLoaded,
    prefetchSandboxPack,
    retrySandboxPack,
    sandboxPackStatus,
} from "./hud/sandboxPack";
import { getLocale, isZhLocaleReady, onLocaleChange, t } from "./i18n";
import { InputController } from "./input/controller";
import { DiepNetClient } from "./net/client";
import { InputFlags } from "./protocol/constants";
import { detectSoftwareRenderer, onCanvasRecover, trackCanvas } from "./render/canvasGuard";
import { ColorPalette } from "./render/colors";
import { TextCache } from "./render/textCache";
import { WorldRenderer } from "./render/world";
import { prefetchZones } from "./render/zonesPack";
import { ArenaHud } from "./ui/arena/arenaHud";
import { isTouch } from "./ui/arena/dom";
import { recovery } from "./ui/accountUi";
import { GameConsole } from "./ui/console";
import { fitVisibleViewport } from "./ui/viewport";

declare global {
    interface Window {
        input?: Record<string, unknown>;
        Game?: Record<string, unknown>;
        __DIEP_NATIVE__?: {
            net: DiepNetClient;
            renderer: WorldRenderer;
            hud: ArenaHud;
            console: GameConsole;
            input: InputController;
            loadouts: LoadoutStore;
        };
    }
}

function collectIssueContext(
    net: DiepNetClient,
    renderer: WorldRenderer,
    hud: ArenaHud,
    loadouts: LoadoutStore,
): IssueContext {
    const ctx: IssueContext = {};
    const pick = (fn: () => void) => { try { fn(); } catch {} };
    pick(() => {
        const el = document.getElementById("source-link");
        const href = el?.getAttribute("href") || (el as HTMLAnchorElement | null)?.href || "";
        if (!href) return;
        let pathname = href;
        try { pathname = new URL(href, window.location.href).pathname; } catch {}
        const last = pathname.replace(/\/+$/, "").split("/").pop();
        if (last) ctx.version = last;
    });
    pick(() => { if (location.host) ctx.host = location.host; });
    pick(() => { if (net.currentGamemode) ctx.mode = net.currentGamemode; });
    pick(() => {
        const alive = net.state.isAlive();
        ctx.alive = alive;
        if (!alive) return;
        const player = net.state.getPlayer();
        const level = net.state.zone?.unit.level ?? net.state.camera?.level;
        if (typeof level === "number" && Number.isFinite(level) && level > 0) ctx.level = Math.round(level);
        if (player) {
            const px = player.transformStamp >= 0 ? player.worldX : player.x;
            const py = player.transformStamp >= 0 ? player.worldY : player.y;
            if (Number.isFinite(px)) ctx.x = Math.round(px);
            if (Number.isFinite(py)) ctx.y = Math.round(py);
        }
    });
    pick(() => {
        const active = (net.state.zone?.loadout ? loadouts.getRecordById(net.state.zone.loadout)?.loadout : null)
            ?? loadouts.getSelectedLoadout();
        if (active) ctx.loadout = encodeShareCode(active.weapons);
    });
    pick(() => {
        if (net.isOpen() && Number.isFinite(net.pingMs) && net.pingMs > 0) ctx.ping = Math.round(net.pingMs);
    });
    pick(() => {
        if (!hud.isHome && Number.isFinite(renderer.perf.fps) && renderer.perf.fps > 0) ctx.fps = renderer.perf.fps;
    });
    pick(() => {
        const lang = getLocale();
        if (lang) ctx.lang = lang;
    });
    pick(() => {
        if (window.innerWidth > 0 && window.innerHeight > 0) {
            const dpr = Number((window.devicePixelRatio || 1).toFixed(2));
            ctx.screen = `${Math.round(window.innerWidth)}x${Math.round(window.innerHeight)}@${dpr}`;
        }
    });
    pick(() => {
        if (typeof window.matchMedia === "function") ctx.touch = isTouch();
    });
    pick(() => {
        if (navigator.userAgent) ctx.agent = navigator.userAgent;
    });
    return ctx;
}

async function bootstrap(): Promise<void> {
    const canvas = document.getElementById("canvas") as HTMLCanvasElement;
    const stage = canvas.parentElement!;
    fitVisibleViewport(stage);
    const loadingEl = document.getElementById("loading");
    if (loadingEl) loadingEl.textContent = t("app.loading");
    trackCanvas(canvas, { isMain: true });
    const ctx = canvas.getContext("2d", { alpha: false })!;

    const palette = new ColorPalette();
    const textCache = new TextCache(512);
    const renderer = new WorldRenderer(palette, textCache);
    const gpuInfo = detectSoftwareRenderer();
    renderer.perf.softwareRenderer = gpuInfo.software;
    const loadouts = new LoadoutStore();
    await Promise.all([
        loadouts.init(),
        getLocale() === "zh-CN" && !isZhLocaleReady() ? ensureSandboxLoaded() : Promise.resolve(true),
    ]);
    if (loadingEl) loadingEl.textContent = t("app.loading");
    onLocaleChange((loc) => {
        if (loc === "zh-CN" && !isZhLocaleReady()) {
            void (sandboxPackStatus() === "failed" ? retrySandboxPack() : ensureSandboxLoaded());
        }
    });

    try {
        if (window.localStorage.getItem("no_retina")) {
            renderer.config.noRetina = true;
        }
    } catch {}

    let viewW = 0, viewH = 0;
    let dpr = 1;
    let inputCtrl: InputController;

    const resize = () => {
        dpr = renderer.config.noRetina || gpuInfo.software ? 1 : window.devicePixelRatio || 1;
        const { left, top, width, height } = stage.getBoundingClientRect();
        viewW = width;
        viewH = height;
        const w = Math.max(1, Math.trunc(width * dpr)), h = Math.max(1, Math.trunc(height * dpr));
        if (canvas.width !== w) canvas.width = w;
        if (canvas.height !== h) canvas.height = h;
        inputCtrl?.setViewport(left, top, width, height);
    };
    window.addEventListener("resize", resize);
    new ResizeObserver(resize).observe(stage);
    // A moving visual viewport can change pointer offsets without changing the stage dimensions.
    window.visualViewport?.addEventListener("scroll", resize);
    resize();

    let hud!: ArenaHud;
    let gameConsole!: GameConsole;
    const toggleConsole = () => {
        gameConsole.toggle();
        inputCtrl?.resetHeld();
    };

    const net = new DiepNetClient({
        onMetadataLoaded: () => {
            palette.loadMap(net.colors);
        },
        onStatusChange: (status, detail) => {
            if (status === "connecting" && !net.state.crossing.active) {
                renderer.resetCamera();
                inputCtrl?.resetHeld(true);
            }
            if (status === "connected" && loadingEl) {
                loadingEl.style.display = "none";
            }
            if (detail && gameConsole) {
                gameConsole.log(`[net] ${detail}`, "#aaaaaa");
            }
        },
        onAccept: () => {
            if (net.currentGamemode === "sandbox") gameConsole.setOpen(false);
            if (hud?.spiral.onAccept()) return;
            hud?.home.onAccept();
        },
        onUpdate: (_tick, now) => {
            inputCtrl?.onServerUpdate(now);
        },
        onPortal: (zone, ticket, seam) => hud?.travel.start(zone, ticket, seam),
        onSpiral: () => hud?.spiral.onPacket(),
        passageInput: () => inputCtrl.passageInput(),
        onArrival: () => {
            inputCtrl.continueAs(net.state.getPlayer()!.key);
            renderer.arrive(net.state, !!(inputCtrl.computeFlags() & InputFlags.dash));
        },
        onConsoleLog: (line, color) => gameConsole?.log(line, color),
        onCommandReply: (line, color) => gameConsole?.log(line, color ? palette.hexString(color) : undefined),
    });

    const params = new URLSearchParams(window.location.search);
    renderer.config.showPerf = params.has("perf") ? params.get("perf") !== "0" : true;
    renderer.config.showFps = renderer.config.showPerf || (params.has("fps") && params.get("fps") !== "0");

    hud = new ArenaHud(
        stage,
        canvas,
        net,
        renderer,
        palette,
        {
            get: (name) => gameConsole?.getConvar(name) ?? null,
            set: (name, value) => { gameConsole?.setConvar(name, value); },
        },
        loadouts,
        () => Boolean(gameConsole?.isOpen)
    );

    gameConsole = new GameConsole(net, renderer, palette, {
        get showScoreboard() {
            return hud.showScoreboard;
        },
        set showScoreboard(v: boolean) {
            hud.showScoreboard = v;
        },
        onRetinaChange: resize,
        onSpawn: (name) => hud.triggerSpawn(name),
        onSandbox: (room) => hud.sandbox(room),
        onIssue: (kind, text) => submitIssue(kind, text, collectIssueContext(net, renderer, hud, loadouts)),
        onToggle: toggleConsole,
        showToggle: true,
    }, stage);
    hud.applySavedSettings();
    if (gpuInfo.software) {
        const swMsg = `检测到浏览器软件光栅化 (${gpuInfo.renderer || "software"})，已自动限制 1x DPR；请在浏览器设置中开启图形硬件加速以解锁极高帧率`;
        gameConsole.log(`[render] ${swMsg}`, "#ffd34d");
        console.warn(`[coretank] ${swMsg}`);
    } else if (gpuInfo.renderer) {
        gameConsole.log(`[render] GPU: ${gpuInfo.renderer} (DPR ${dpr.toFixed(2)})`, "#8fd4a0");
    }
    onCanvasRecover((count) => {
        const msg = t("render.canvasRestored", { count });
        gameConsole.log(`[render] ${msg}`, "#ffd34d");
        console.info(`[coretank] ${msg}`);
    });

    inputCtrl = new InputController(
        canvas,
        net,
        (sx, sy, out) => renderer.screenToWorld(sx, sy, out),
        {
            onPointerDown: (x, y, btn) => hud.onPointerDown(x, y, btn),
            onPointerMove: (x, y) => hud.onPointerMove(x, y),
            hasMenuTarget: (x, y) => hud.hasMenuTarget(x, y),
            selectMenuTarget: (x, y) => hud.selectMenuTarget(x, y),
            onToggleConsole: toggleConsole,
            isConsoleOpen: () => gameConsole.isOpen,
            isChatOpen: () => hud.chat.isOpen,
            onOpenPhrases: () => hud.chat.openPhrases(),
            isOverlayOpen: () => hud.isOverlayOpen(),
            isTyping: () => hud.isTyping(),
            onEnterPressed: () => hud.onEnterPressed(),
            onOpenHangar: () => hud.openHangar(),
            onCycleLoadout: (dir) => hud.cycleLoadout(dir),
        },
        true
    );
    resize();
    hud.setInputController(inputCtrl);

    // Expose diep.io / diepcustom compatible window.input & window.Game APIs
    window.input = {
        get_convar: (key: string) => gameConsole.getConvar(String(key)),
        set_convar: (key: string, val: unknown) => gameConsole.setConvar(String(key), String(val)),
        execute: (cmd: string) => gameConsole.execute(String(cmd)),
        print_convar_help: () => gameConsole.execute("help"),
        should_prevent_unload: () => net.state.isAlive(),
    };

    window.Game = {
        get socket() {
            return net.socket;
        },
        spawn: (name: string) => hud.triggerSpawn(name),
        reconnect: () => net.reconnect(),
        reloadServers: () => net.reloadServers(),
        reloadTanks: () => net.reloadTanks(),
        reloadCommands: () => net.reloadCommands(),
        reloadColors: async () => {
            const c = await net.reloadColors();
            palette.loadMap(c);
        },
    };

    window.__DIEP_NATIVE__ = {
        net,
        renderer,
        hud,
        console: gameConsole,
        input: inputCtrl,
        loadouts,
    };

    // Wait briefly for Ubuntu font if available, without blocking startup
    if (document.fonts) {
        document.fonts.ready.then(() => textCache.clear()).catch(() => {});
    }

    // Load REST metadata and connect
    await net.loadAllMetadata();
    if (loadingEl) loadingEl.style.display = "none";
    const initialMode = net.pickInitialGamemode();
    try {
        await initializeAccount();
        hud.home.connect(initialMode);
        prefetchZones();
        prefetchSandboxPack();
    } catch (error) {
        recovery(errorText(error));
    }

    // Main animation loop: Canvas2D & HUD rendering are strictly phase-locked to requestAnimationFrame
    // (VSync / BeginMainFrame, or uncapped when browser runs with --disable-frame-rate-limit) so D3D11/Viz
    // SwapChain backpressure never causes off-VSync judder. When uncappedFps is enabled on a VSync display,
    // MessageChannel runs lightweight 250Hz sub-frame input/aim polling without touching the canvas SwapChain.
    let lastTime = performance.now();
    let lastInputStepTime = lastTime;
    let lastBgRenderAt = -Infinity;
    let lastBgW = 0;
    let lastBgH = 0;
    let lastBgDpr = 0;
    let rafId = 0;
    let inputTimerId = 0;
    const shouldSubstepInput = (): boolean => {
        if (document.hidden || hud.isHome || hud.hangar.isOpen || hud.travel.active) return false;
        return renderer.config.uncappedFps;
    };

    const scheduleInputSubstep = () => {
        if (inputTimerId !== 0 || !shouldSubstepInput()) return;
        inputTimerId = window.setTimeout(() => {
            inputTimerId = 0;
            if (!shouldSubstepInput()) return;
            const now = performance.now();
            // Leave a guard band if a VSync frame just ran or is imminent
            if (now - lastTime < 3.5) {
                scheduleInputSubstep();
                return;
            }
            const dtSec = Math.min(0.05, Math.max(0, (now - lastInputStepTime) / 1000));
            lastInputStepTime = now;
            inputCtrl.step(dtSec, net.pingMs);
            inputCtrl.tickSend(now);
            scheduleInputSubstep();
        }, 4);
    };

    const scheduleRaf = () => {
        if (rafId === 0) {
            rafId = requestAnimationFrame(onRaf);
        }
    };

    const kickLoop = () => {
        if (!shouldSubstepInput() && inputTimerId !== 0) {
            clearTimeout(inputTimerId);
            inputTimerId = 0;
        }
        scheduleRaf();
        scheduleInputSubstep();
    };

    const onRaf = () => {
        rafId = 0;
        const now = performance.now();
        const maxFps = renderer.config.fpsMax;
        if (maxFps > 0) {
            const minMs = 1000 / maxFps;
            if (now - lastTime < minMs - 0.5) {
                scheduleRaf();
                return;
            }
        }
        const rawDtMs = Math.max(0, now - lastTime);
        const dtSec = Math.min(0.1, rawDtMs / 1000);
        const inputDtSec = Math.min(0.1, Math.max(0, (now - lastInputStepTime) / 1000));
        lastTime = now;
        lastInputStepTime = now;
        net.markFrame(now);
        hud.travel.update(now);
        if (hud.travel.active) {
            if (hud.travel.isBorderCrossing && !hud.isHome) {
                renderer.renderCrossing(ctx, net.state, viewW, viewH, dpr, now);
            }
            scheduleRaf();
            return;
        }

        const inputCtx = inputCtrl.step(inputDtSec, net.pingMs);
        renderer.prepareFrame(net.state, viewW, viewH, now, dtSec, inputCtx);
        inputCtrl.tickSend(now);
        if (!hud.isHome) {
            const geomChanged = viewW !== lastBgW || viewH !== lastBgH || dpr !== lastBgDpr;
            if (!hud.hangar.isOpen || geomChanged || now - lastBgRenderAt >= 250) {
                renderer.render(ctx, net.state, viewW, viewH, dpr, now, dtSec, inputCtx, true);
                lastBgRenderAt = now;
                lastBgW = viewW;
                lastBgH = viewH;
                lastBgDpr = dpr;
            }
        }
        hud.perfLeftOffset = gameConsole.toggleRight;
        hud.render(ctx, net.state, viewW, viewH, dpr, now, dtSec);

        scheduleRaf();
        scheduleInputSubstep();
    };
    document.addEventListener("visibilitychange", kickLoop);
    (gameConsole as unknown as { opts: { onFpsModeChange?: () => void } }).opts.onFpsModeChange = kickLoop;
    kickLoop();
}

bootstrap().catch((err) => {
    console.error("[coretank] bootstrap failed:", err);
    const el = document.getElementById("loading");
    if (el) el.textContent = t("app.initFailed", { error: String(err) });
});
