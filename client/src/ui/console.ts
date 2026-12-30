import type { DiepNetClient } from "../net/client";
import type { ColorPalette } from "../render/colors";
import type { WorldRenderer } from "../render/world";
import { onLocaleChange, t } from "../i18n";
import {
    ISSUE_TEXT_MAX,
    ISSUE_TEXT_MIN,
    isIssueKind,
    isValidSandboxRoomCode,
    type IssueKind,
} from "../../../shared/src";

export interface ConvarOptions {
    showScoreboard: boolean;
    onRetinaChange: () => void;
    onFpsModeChange?: () => void;
    onSpawn: (name: string) => void;
    onSandbox: (room: string) => void;
    onIssue?: (kind: IssueKind, text: string) => Promise<string>;
    onToggle?: () => void;
    showToggle?: boolean;
}

interface LocalCmd {
    id: string;
    usage: string | (() => string);
    description: string | (() => string);
    run: (args: string[], rawArgs: string) => string | void;
}

const ISSUE_ZH_ALIASES = new Map<string, IssueKind>([
    ["错误", "bug"],
    ["改进", "enhancement"],
    ["建议", "suggestion"],
    ["数值", "balance"],
    ["其他", "other"],
]);

export type ParsedIssueCommand =
    | { ok: true; kind: IssueKind; text: string }
    | { ok: false; reason: "usage" | "short" | "long"; length?: number };

export function extractRawArgs(line: string): string {
    const trimmed = line.trim();
    const space = trimmed.search(/\s/);
    return space === -1 ? "" : trimmed.slice(space).trimStart();
}

export function resolveIssueKind(raw: string): IssueKind | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const lower = trimmed.toLowerCase();
    if (isIssueKind(lower)) return lower;
    return ISSUE_ZH_ALIASES.get(trimmed) ?? null;
}

export function parseIssueArgs(rawArgs: string): ParsedIssueCommand {
    const trimmed = rawArgs.trim();
    if (!trimmed) return { ok: false, reason: "usage" };
    const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(trimmed);
    if (!match) return { ok: false, reason: "usage" };
    const kind = resolveIssueKind(match[1]);
    if (!kind) return { ok: false, reason: "usage" };
    const text = (match[2] ?? "").trim();
    if (!text) return { ok: false, reason: "usage" };
    const length = [...text].length;
    if (length < ISSUE_TEXT_MIN) return { ok: false, reason: "short", length };
    if (length > ISSUE_TEXT_MAX) return { ok: false, reason: "long", length };
    return { ok: true, kind, text };
}

function tokenizeCommand(line: string): string[] {
    const tokens: string[] = [];
    let cur = "";
    let quote: string | null = null;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (quote) {
            if (ch === quote) {
                quote = null;
            } else if (ch === "\\" && i + 1 < line.length) {
                cur += line[++i];
            } else {
                cur += ch;
            }
        } else if (ch === '"' || ch === "'") {
            quote = ch;
        } else if (/\s/.test(ch)) {
            if (cur.length > 0) {
                tokens.push(cur);
                cur = "";
            }
        } else {
            cur += ch;
        }
    }
    if (cur.length > 0) tokens.push(cur);
    return tokens;
}

function parseBool(v: string): boolean {
    const s = v.toLowerCase();
    return s === "1" || s === "true" || s === "on" || s === "yes";
}

function parseHexColor(v: string): number | null {
    const cleaned = v.trim().replace(/^0x|^#/i, "");
    if (!/^[0-9a-f]{6}$/i.test(cleaned)) return null;
    return parseInt(cleaned, 16) >>> 0;
}

export class GameConsole {
    public isOpen = false;
    private root: HTMLElement;
    private toggleBtn?: HTMLButtonElement;
    private cachedToggleRight = 6;
    private logEl: HTMLDivElement;
    private inputEl: HTMLInputElement;
    private history: string[] = [];
    private historyIdx = -1;

    private net: DiepNetClient;
    private renderer: WorldRenderer;
    private palette: ColorPalette;
    private opts: ConvarOptions;
    private localCmds = new Map<string, LocalCmd>();
    private convars = new Map<string, { get: () => string; set: (v: string) => string | void }>();

    public constructor(
        net: DiepNetClient,
        renderer: WorldRenderer,
        palette: ColorPalette,
        opts: ConvarOptions,
        stage: HTMLElement,
    ) {
        this.net = net;
        this.renderer = renderer;
        this.palette = palette;
        this.opts = opts;

        this.registerConvars();
        this.registerCommands();

        let toggleLabel: HTMLSpanElement | null = null;
        if (opts.showToggle !== false) {
            const btn = this.toggleBtn = document.createElement("button");
            btn.id = "console-toggle";
            btn.className = "diep-tile";
            btn.type = "button";
            btn.setAttribute("aria-controls", "nativeConsole");
            btn.setAttribute("aria-expanded", "false");
            btn.setAttribute("aria-keyshortcuts", "Home");

            const icon = document.createElement("span");
            icon.className = "console-toggle-icon";
            icon.setAttribute("aria-hidden", "true");
            icon.textContent = ">_";

            toggleLabel = document.createElement("span");
            toggleLabel.className = "console-toggle-label";

            btn.append(icon, toggleLabel);
            btn.addEventListener("click", () => {
                btn.blur();
                if (this.opts.onToggle) this.opts.onToggle();
                else this.toggle();
            });
            stage.appendChild(btn);
            if (typeof ResizeObserver !== "undefined") {
                new ResizeObserver(() => this.measureToggleRight()).observe(btn);
            }
            window.addEventListener("resize", () => this.measureToggleRight());
        }

        this.root = document.createElement("section");
        this.root.id = "nativeConsole";
        this.root.hidden = true;
        this.root.setAttribute("role", "region");

        const header = document.createElement("header");
        header.className = "console-header";

        const title = document.createElement("span");
        title.className = "console-title";

        const hint = document.createElement("span");
        hint.className = "console-hint";
        hint.textContent = "Home · Esc";

        const actions = document.createElement("span");
        actions.className = "console-actions";

        const clearBtn = document.createElement("button");
        clearBtn.type = "button";
        clearBtn.className = "diep-tile console-clear";
        clearBtn.addEventListener("click", () => {
            this.logEl.textContent = "";
            this.inputEl.focus({ preventScroll: true });
        });

        const close = document.createElement("button");
        close.type = "button";
        close.className = "diep-tile diep-tile-close console-close";
        close.textContent = "×";
        close.addEventListener("click", () => this.setOpen(false));

        const syncLocale = () => {
            const label = t("console.toggle");
            const full = t("controls.console");
            if (this.toggleBtn && toggleLabel) {
                toggleLabel.textContent = label;
                this.toggleBtn.setAttribute("aria-label", full);
                this.toggleBtn.title = `${full} (Home)`;
                this.measureToggleRight();
            }
            this.root.setAttribute("aria-label", full);
            title.textContent = full;
            clearBtn.textContent = t("console.clear");
            const closeLabel = t("console.close");
            close.setAttribute("aria-label", closeLabel);
            close.title = `${closeLabel} (Home / Esc)`;
        };
        syncLocale();
        onLocaleChange(syncLocale);

        actions.append(clearBtn, close);
        header.append(title, hint, actions);

        this.logEl = document.createElement("div");
        this.logEl.id = "nativeConsoleLog";
        this.logEl.tabIndex = 0;
        this.logEl.setAttribute("role", "region");
        this.logEl.setAttribute("aria-label", "Console output");

        const bar = document.createElement("form");
        bar.className = "console-bar";

        const prompt = document.createElement("span");
        prompt.className = "console-prompt";
        prompt.textContent = ">";
        prompt.setAttribute("aria-hidden", "true");

        this.inputEl = document.createElement("input");
        this.inputEl.type = "text";
        this.inputEl.setAttribute("aria-label", "Console command");
        this.inputEl.placeholder = "Type command ('help', Tab to autocomplete)…";
        this.inputEl.autocomplete = "off";
        this.inputEl.autocapitalize = "none";
        this.inputEl.enterKeyHint = "send";
        this.inputEl.spellcheck = false;

        const submitLine = () => {
            const line = this.inputEl.value.trim();
            this.inputEl.value = "";
            if (line) {
                if (tokenizeCommand(line)[0] !== "util_set_dev_password") {
                    this.history.push(line);
                    if (this.history.length > 100) this.history.shift();
                    this.log(`> ${line}`, "#8efffb");
                }
                this.historyIdx = this.history.length;
                this.execute(line);
            }
            this.inputEl.focus({ preventScroll: true });
        };

        const runBtn = document.createElement("button");
        runBtn.type = "submit";
        runBtn.className = "diep-tile diep-tile-primary console-run";
        runBtn.textContent = "Run";
        runBtn.addEventListener("mousedown", (e) => {
            if (document.activeElement === this.inputEl) e.preventDefault();
        });

        bar.addEventListener("submit", (e) => {
            e.preventDefault();
            submitLine();
        });
        bar.append(prompt, this.inputEl, runBtn);
        this.root.append(header, this.logEl, bar);
        stage.appendChild(this.root);

        globalThis.addEventListener?.(
            "keydown",
            (e) => {
                const ev = e as KeyboardEvent;
                if (!this.isOpen || ev.isComposing || ev.keyCode === 229) return;
                if (ev.key === "Escape" || ev.code === "Escape") {
                    ev.preventDefault();
                    ev.stopImmediatePropagation();
                    this.setOpen(false);
                }
            },
            true,
        );
        this.root.addEventListener("keydown", (e) => {
            if (e.isComposing || e.keyCode === 229) return;
            if (e.code === "Escape" || (e.code === "Home" && e.target !== this.logEl)) {
                e.preventDefault();
                e.stopPropagation();
                this.setOpen(false);
            }
        });
        this.logEl.addEventListener("keydown", (e) => {
            // Let Home/End navigate the scroll region, not the game's global console shortcut.
            if (e.code === "Home") e.stopPropagation();
        });
        this.inputEl.addEventListener("keydown", (e) => {
            if (e.isComposing || e.keyCode === 229) return;
            if (e.code === "Enter" || e.code === "NumpadEnter") {
                e.preventDefault();
                submitLine();
                return;
            }
            if (e.code === "ArrowUp") {
                e.preventDefault();
                if (this.history.length > 0) {
                    this.historyIdx = Math.max(0, this.historyIdx - 1);
                    this.inputEl.value = this.history[this.historyIdx] || "";
                }
                return;
            }
            if (e.code === "ArrowDown") {
                e.preventDefault();
                if (this.historyIdx < this.history.length - 1) {
                    this.historyIdx++;
                    this.inputEl.value = this.history[this.historyIdx] || "";
                } else {
                    this.historyIdx = this.history.length;
                    this.inputEl.value = "";
                }
                return;
            }
            if (e.code === "Tab") {
                e.preventDefault();
                this.autocomplete();
            }
        });

        this.log("CoreTank client ready. Type 'help' for commands.", "#85e37d");
    }

    private registerConvars(): void {
        const cfg = this.renderer.config;
        const boolVar = (name: string, get: () => boolean, set: (v: boolean) => void) => {
            this.convars.set(name, {
                get: () => String(get()),
                set: (v) => set(parseBool(v)),
            });
        };

        boolVar("ren_fps", () => cfg.showFps, (v) => (cfg.showFps = v));
        boolVar("ren_perf", () => cfg.showPerf, (v) => (cfg.showPerf = v));
        boolVar("ren_fps_uncapped", () => cfg.uncappedFps, (v) => {
            cfg.uncappedFps = v;
            this.opts.onFpsModeChange?.();
        });
        this.convars.set("ren_fps_max", {
            get: () => String(cfg.fpsMax),
            set: (v) => {
                const n = parseFloat(v);
                if (Number.isFinite(n)) {
                    cfg.fpsMax = n <= 0 ? 0 : Math.max(15, Math.min(4000, Math.round(n)));
                    if (cfg.fpsMax > 0) cfg.uncappedFps = true;
                    this.opts.onFpsModeChange?.();
                }
            },
        });
        boolVar("ren_raw_health_values", () => cfg.rawHealthValues, (v) => (cfg.rawHealthValues = v));
        boolVar("ren_solid_background", () => cfg.solidBackground, (v) => (cfg.solidBackground = v));
        boolVar("ren_grid", () => cfg.showGrid, (v) => (cfg.showGrid = v));
        boolVar("ren_health_bars", () => cfg.showHealthBars, (v) => (cfg.showHealthBars = v));
        boolVar("ren_names", () => cfg.showNames, (v) => (cfg.showNames = v));
        boolVar("ren_hitboxes", () => cfg.showHitboxes, (v) => (cfg.showHitboxes = v));
        boolVar("ren_minimap", () => cfg.showMinimap, (v) => (cfg.showMinimap = v));
        boolVar("ren_minimap_viewport", () => cfg.minimapViewport, (v) => (cfg.minimapViewport = v));
        boolVar("ren_stroke_soft_color", () => cfg.strokeSoftColor, (v) => (cfg.strokeSoftColor = v));
        boolVar("ren_scoreboard", () => this.opts.showScoreboard, (v) => (this.opts.showScoreboard = v));
        boolVar("net_predict_movement", () => this.renderer.predictor.enabled, (v) => (this.renderer.predictor.enabled = v));
        boolVar("ren_predict_aim", () => cfg.predictAim, (v) => (cfg.predictAim = v));
        boolVar(
            "no_retina",
            () => cfg.noRetina,
            (v) => {
                cfg.noRetina = v;
                try {
                    if (v) window.localStorage.setItem("no_retina", "1");
                    else window.localStorage.removeItem("no_retina");
                } catch {}
                this.opts.onRetinaChange();
            }
        );

        this.convars.set("ren_grid_base_alpha", {
            get: () => String(this.palette.gridBaseAlpha),
            set: (v) => {
                const n = parseFloat(v);
                if (Number.isFinite(n)) this.palette.gridBaseAlpha = Math.max(0, Math.min(1, n));
            },
        });
        this.convars.set("ren_border_color_alpha", {
            get: () => String(this.palette.borderAlpha),
            set: (v) => {
                const n = parseFloat(v);
                if (Number.isFinite(n)) this.palette.borderAlpha = Math.max(0, Math.min(1, n));
            },
        });
        this.convars.set("ren_stroke_soft_color_intensity", {
            get: () => "0.25",
            set: (v) => {
                const n = parseFloat(v);
                if (Number.isFinite(n)) this.palette.setStrokeDarken(n);
            },
        });
        this.convars.set("ren_background_color", {
            get: () => this.palette.background,
            set: (v) => {
                const c = parseHexColor(v);
                if (c !== null) this.palette.background = this.palette.hexString(c);
            },
        });
        this.convars.set("ren_border_color", {
            get: () => this.palette.border,
            set: (v) => {
                const c = parseHexColor(v);
                if (c !== null) this.palette.border = this.palette.hexString(c);
            },
        });
        this.convars.set("ren_health_fill_color", {
            get: () => this.palette.healthBarFg,
            set: (v) => {
                const c = parseHexColor(v);
                if (c !== null) this.palette.healthBarFg = this.palette.hexString(c);
            },
        });
        this.convars.set("ren_health_background_color", {
            get: () => this.palette.healthBarBg,
            set: (v) => {
                const c = parseHexColor(v);
                if (c !== null) this.palette.healthBarBg = this.palette.hexString(c);
            },
        });
        this.convars.set("ren_xp_bar_fill_color", {
            get: () => this.palette.xpBarColor,
            set: (v) => {
                const c = parseHexColor(v);
                if (c !== null) this.palette.xpBarColor = this.palette.hexString(c);
            },
        });
        this.convars.set("ren_score_bar_fill_color", {
            get: () => this.palette.scoreBarColor,
            set: (v) => {
                const c = parseHexColor(v);
                if (c !== null) this.palette.scoreBarColor = this.palette.hexString(c);
            },
        });
        this.convars.set("ren_stroke_solid_color", {
            get: () => this.palette.solidStrokeColor,
            set: (v) => {
                const c = parseHexColor(v);
                if (c !== null) this.palette.solidStrokeColor = this.palette.hexString(c);
            },
        });
    }

    private registerCommands(): void {
        const add = (
            id: string,
            usage: string | (() => string),
            description: string | (() => string),
            run: (args: string[], rawArgs: string) => string | void,
        ) => {
            this.localCmds.set(id, { id, usage, description, run });
        };

        add("help", "", "Lists local commands, convars, and server commands", () => {
            this.log("--- Local Commands ---", "#ffe869");
            for (const c of this.localCmds.values()) {
                const usage = typeof c.usage === "function" ? c.usage() : c.usage;
                const description = typeof c.description === "function" ? c.description() : c.description;
                this.log(`  ${c.id} ${usage} — ${description}`);
            }
            this.log("--- Convars (set with: name value) ---", "#ffe869");
            const names = Array.from(this.convars.keys()).sort();
            this.log("  " + names.join(", "));
            if (this.net.commands.length > 0) {
                this.log("--- Server Commands ---", "#ffe869");
                for (const c of this.net.commands) {
                    if (
                        typeof c.permissionLevel === "number" &&
                        this.net.state.permissionLevel >= 0 &&
                        c.permissionLevel > this.net.state.permissionLevel
                    ) {
                        continue;
                    }
                    const description = c.id === "chat_mute" ? t("chat.helpMute")
                        : c.id === "chat_unmute" ? t("chat.helpUnmute") : c.description;
                    this.log(`  ${c.id} ${c.usage || ""} — ${description || ""}`);
                }
            }
        });

        add("clear", "", "Clears console output", () => {
            this.logEl.textContent = "";
        });

        add("con_toggle", "", "Toggles the console", () => {
            this.toggle();
        });

        add("game_spawn", "[name]", "Spawns in the current arena with the given name", (args) => {
            const name = args.join(" ");
            this.opts.onSpawn(name);
            return `Spawning as "${name}"`;
        });

        add("sandbox", "[code|leave]", t("sandbox.help"), (args) => {
            const room = args[0] ?? "";
            if (args.length > 1) return t("sandbox.help");
            if (room.toLowerCase() === "leave") {
                if (this.net.currentGamemode === "sandbox") {
                    this.opts.onSandbox("leave");
                    this.setOpen(false);
                }
                return;
            }
            let saved = false;
            try { saved = Boolean(window.localStorage.getItem("password")); } catch {}
            if (!saved) return t("sandbox.needPassword");
            if (room && !isValidSandboxRoomCode(room)) return t("sandbox.help");
            this.opts.onSandbox(room);
        });

        add("issue", () => t("issue.usageArgs"), () => t("issue.help"), (_args, rawArgs) => {
            const parsed = parseIssueArgs(rawArgs);
            if (!parsed.ok) {
                if (parsed.reason === "short") {
                    this.log(t("issue.tooShort", { min: ISSUE_TEXT_MIN }), "#ff8e8e");
                } else if (parsed.reason === "long") {
                    this.log(t("issue.tooLong", { max: ISSUE_TEXT_MAX, count: parsed.length ?? 0 }), "#ff8e8e");
                } else {
                    this.log(t("issue.usage", { min: ISSUE_TEXT_MIN, max: ISSUE_TEXT_MAX }), "#ffe869");
                    this.log(t("issue.types"), "#ffe869");
                }
                return;
            }
            const onIssue = this.opts.onIssue;
            if (!onIssue) {
                this.log(t("issue.unavailable"), "#ff8e8e");
                return;
            }
            this.log(t("issue.sending"), "#aaaaaa");
            let pending: Promise<string>;
            try {
                pending = onIssue(parsed.kind, parsed.text);
            } catch (error) {
                this.log(this.issueErrorMessage(error), "#ff8e8e");
                return;
            }
            void pending.then(
                (id) => {
                    this.log(t("issue.sent", { id }), "#85e37d");
                    this.log(t("issue.attached"), "#aaaaaa");
                },
                (error) => {
                    this.log(this.issueErrorMessage(error), "#ff8e8e");
                }
            );
        });

        add("lb_reconnect", "", "Reconnects to the current server", () => {
            this.net.reconnect();
            return "Reconnecting...";
        });

        add("net_replace_color", "[id] [hex]", "Replaces palette color id with hex (e.g. 0x00b2e1)", (args) => {
            const id = parseInt(args[0], 10);
            const hex = parseHexColor(args[1] || "");
            if (!Number.isFinite(id) || hex === null) return "Usage: net_replace_color <id> <0xRRGGBB>";
            this.palette.setColor(id, hex);
            return `Color ${id} -> ${this.palette.hexString(hex)}`;
        });

        add("net_replace_colors", "[hex...]", "Replaces sequential palette colors starting from 0", (args) => {
            let updated = 0;
            for (let i = 0; i < args.length; i++) {
                const hex = parseHexColor(args[i]);
                if (hex !== null) {
                    this.palette.setColor(i, hex);
                    updated++;
                }
            }
            return `Updated ${updated} colors`;
        });

        add("ui_replace_colors", "[hex...]", "Replaces the 8 stat bar colors (key 8 -> key 1)", (args) => {
            let updated = 0;
            for (let i = 0; i < Math.min(8, args.length); i++) {
                const hex = parseHexColor(args[i]);
                if (hex !== null) {
                    this.palette.statColors[i] = this.palette.hexString(hex);
                    updated++;
                }
            }
            return `Updated ${updated} UI colors`;
        });

        add("util_set_dev_password", "[password]", "Sets dev password in localStorage (reconnect required)", (args) => {
            if (!args[0]) return "Usage: util_set_dev_password <password>";
            try {
                window.localStorage.setItem("password", args[0]);
            } catch {}
            return "Password saved. Run lb_reconnect to apply.";
        });

        add("util_reload_servers", "", "Reloads /api/servers", () => {
            this.net.reloadServers();
            return "Reloading servers...";
        });
        add("util_reload_tanks", "", "Reloads /api/tanks", () => {
            this.net.reloadTanks();
            return "Reloading tanks...";
        });
        add("util_reload_commands", "", "Reloads /api/commands", () => {
            this.net.reloadCommands();
            return "Reloading commands...";
        });
        add("util_reload_colors", "", "Reloads /api/colors", () => {
            this.net.reloadColors().then((c) => this.palette.loadMap(c));
            return "Reloading colors...";
        });
    }

    private measureToggleRight(): void {
        const btn = this.toggleBtn;
        if (!btn || btn.hidden || !btn.offsetWidth) {
            this.cachedToggleRight = 6;
            return;
        }
        this.cachedToggleRight = btn.offsetLeft + btn.offsetWidth + 10;
    }

    public get toggleRight(): number {
        return this.cachedToggleRight;
    }

    public toggle(): void {
        this.setOpen(!this.isOpen);
    }

    public setOpen(open: boolean): void {
        this.isOpen = open;
        this.root.hidden = !open;
        this.toggleBtn?.setAttribute("aria-expanded", String(open));
        if (open) {
            this.inputEl.focus({ preventScroll: true });
            this.logEl.scrollTop = this.logEl.scrollHeight;
        } else {
            const active = document.activeElement;
            if (active instanceof HTMLElement && (this.root.contains(active) || active === this.toggleBtn)) {
                active.blur();
            }
        }
    }

    public log(text: string, color = "#f2f2f2"): void {
        const log = this.logEl;
        const top = this.isOpen ? log.scrollTop : 0;
        const follow = this.isOpen && log.scrollHeight - log.clientHeight - top <= 2;
        const div = document.createElement("div");
        div.textContent = text;
        div.style.color = color;
        log.appendChild(div);
        let trimmed = 0;
        if (log.childElementCount > 300) {
            const first = log.firstElementChild!;
            if (this.isOpen && !follow) trimmed = first.getBoundingClientRect().height;
            first.remove();
        }
        if (follow) log.scrollTop = log.scrollHeight;
        else if (trimmed) log.scrollTop = top - trimmed;
    }

    public getConvar(key: string): string | null {
        const cv = this.convars.get(key);
        return cv ? cv.get() : null;
    }

    public setConvar(key: string, val: string): boolean {
        const cv = this.convars.get(key);
        if (!cv) return false;
        cv.set(val);
        return true;
    }

    private issueErrorMessage(error: unknown): string {
        const code = error instanceof Error ? error.message : "";
        switch (code) {
            case "rateLimited": return t("issue.rateLimited");
            case "invalidKey": return t("issue.invalidKey");
            case "badRequest": return t("issue.badRequest");
            case "unavailable": return t("issue.unavailable");
            default: return t("issue.networkError");
        }
    }

    public execute(line: string): void {
        const trimmed = line.trim();
        const tokens = tokenizeCommand(trimmed);
        if (tokens.length === 0) return;
        const [cmd, ...args] = tokens;

        const local = this.localCmds.get(cmd);
        if (local) {
            const out = local.run(args, extractRawArgs(trimmed));
            if (typeof out === "string" && out) this.log(out);
            return;
        }

        const cv = this.convars.get(cmd);
        if (cv) {
            if (args.length === 0) {
                this.log(`${cmd} = ${cv.get()}`);
            } else {
                cv.set(args.join(" "));
                this.log(`${cmd} = ${cv.get()}`);
            }
            return;
        }

        // Forward to server command handler (0x06)
        if (this.net.isOpen()) {
            this.net.sendCommand(cmd, args);
        } else {
            this.log(`Not connected; cannot send command '${cmd}'`, "#ff8e8e");
        }
    }

    private autocomplete(): void {
        const val = this.inputEl.value;
        if (!val || val.includes(" ")) return;
        const prefix = val.toLowerCase();
        const pool = new Set<string>();
        for (const k of this.localCmds.keys()) pool.add(k);
        for (const k of this.convars.keys()) pool.add(k);
        for (const c of this.net.commands) pool.add(c.id);

        const matches = Array.from(pool)
            .filter((s) => s.toLowerCase().startsWith(prefix))
            .sort();
        if (matches.length === 1) {
            this.inputEl.value = matches[0] + " ";
        } else if (matches.length > 1) {
            this.log(matches.join("  "), "#aaaaaa");
            // Complete longest common prefix
            let common = matches[0];
            for (let i = 1; i < matches.length; i++) {
                let j = 0;
                while (j < common.length && j < matches[i].length && common[j] === matches[i][j]) j++;
                common = common.slice(0, j);
            }
            if (common.length > val.length) this.inputEl.value = common;
        }
    }
}
