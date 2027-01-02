import {
    CHAT_MAX_CODE_POINTS,
    ChatChannel,
    ChatKind,
    isValidSandboxRoomCode,
    normalizeSandboxRoomCode,
    type PublicChatChannelValue,
} from "../../../shared/src";
import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import { SQUAD, type SquadInviteOutcome, type SquadView } from "../../../shared/src/squad";
import { account, errorText, requestSquad } from "../account";
import { getLocale, t, type MessageKey } from "../i18n";
import { chatText, phraseText } from "../i18n/chat";
import type { DiepNetClient } from "../net/client";
import { ComponentBit, NameFlags } from "../protocol/constants";
import { isSpiralRoom, type ChatLogLine, type WorldState } from "../protocol/state";
import { resolveZoneId } from "../render/zoneTheme";
import { el, noFocus, setShown, setStyle, setText, toggleClass, withIcon } from "../ui/arena/dom";
import { ICONS } from "../ui/arena/icons";
import { blockedNames, setBlocked } from "../ui/arena/chatBlocks";
import {
    applyCompletion,
    availableCommands,
    computeCompletions,
    findChatCommand,
    formatNameArg,
    isCommandAvailable,
    parseSingleNameArg,
    parseWhisperArgs,
    unavailableReasonKey,
    type ChatCommandDef,
    type ChatMode,
    type CompletionContext,
    type CompletionItem,
    type PlayerCandidate,
} from "./chatCommands";

type Line = ChatLogLine;

/** How long "Block" and then "Unblock" stay after a click without being used. */
const BLOCK_ACTION_MS = 6000;
/** Extra input headroom when typing a slash command prefix + player name so the message body still fits 100 chars. */
const COMMAND_INPUT_EXTRA = 40;
const PEERS_REFRESH_MS = 2000;
const SQUAD_VIEW_REFRESH_MS = 3000;

export interface RoomChatHost {
    resetHeld(): void;
    playerName(): string;
    answerSquadInvite(accept: boolean): { id: number; from: string } | null;
}

function channelClass(channel: number): string {
    if (channel === ChatChannel.Squad) return "is-squad";
    if (channel === ChatChannel.World) return "is-world";
    return "is-room";
}

function clampCodePoints(text: string, max: number): string {
    const points = Array.from(text);
    return points.length > max ? points.slice(0, max).join("") : text;
}

const KNOWN_ZONE_SET: ReadonlySet<string> = new Set(EXPEDITION.enabled);

function formatZoneShort(zone: string | undefined): string {
    if (!zone) return "";
    if (KNOWN_ZONE_SET.has(zone)) return t(`mode.${zone}` as MessageKey);
    if (zone === "sandbox" || zone === "pvp") return t("chat.peer.otherZone");
    return "";
}

export class RoomChat {
    private channelLabel(channel: number): string {
        if (channel === ChatChannel.Squad) return t("squad.title");
        if (channel === ChatChannel.World) return t("chat.world");
        return t(this.net.state.zone ? "squad.zone" : "chat.all");
    }

    private readonly log = el("div", "ah-chat-log", { role: "log" });
    private readonly buttonLabel = el("span", "ah-chat-btn-lbl");
    private readonly button = withIcon(
        el("button", "ah-chat-trigger touch-chat ol-thin", { type: "button" }, [this.buttonLabel]),
        ICONS.chat
    );
    private readonly input = el("input", "ah-chat-input", {
        type: "text",
        autocomplete: "off",
        enterkeyhint: "send",
        hidden: true,
    });
    private readonly switcher = el("button", "ah-chat-chip ah-chat-switcher ol-thin", {
        type: "button",
        hidden: true,
    });
    private readonly phrasesHead = el("div", "ah-phrases-head");
    private readonly phrasesGrid = el("div", "ah-phrases-grid");
    private readonly phrases = el("div", "ah-chat-phrases", { hidden: true, tabindex: -1 }, [
        this.phrasesHead,
        this.phrasesGrid,
    ]);
    private readonly suggest = el("div", "ah-chat-suggest", {
        role: "listbox",
        hidden: true,
        tabindex: -1,
    });
    private readonly quickLabel = el("span", "ah-chat-quick-lbl");
    private phrasesKey = "";
    private readonly quick = withIcon(
        el("button", "ab ab-blue ah-chat-quick touch-phrases", { type: "button", hidden: true }, [this.quickLabel]),
        ICONS.phrases
    );
    private readonly send = el("button", "ab ab-green ah-chat-send touch-send", { type: "button", hidden: true });
    private readonly controls = el("div", "ah-chat-controls", {}, [
        this.button,
        this.switcher,
        this.input,
        this.quick,
        this.send,
    ]);
    private touch = false;
    private readonly blockAction = el("button", "ab ab-red ah-chat-block-btn", { type: "button", hidden: true });
    private blockTimer = 0;
    public readonly root = el("section", "ah-chat", { id: "room-chat", hidden: true }, [
        this.log,
        this.blockAction,
        this.phrases,
        this.suggest,
        this.controls,
    ]);
    /** The log and the buttons separately, so a panel over one of them does not hide the other. */
    public readonly parts: readonly HTMLElement[] = [this.log, this.controls];

    private channel: PublicChatChannelValue = ChatChannel.Room;
    private inSquad = false;
    private isZone = false;
    private inLobby = false;
    private lastMessage?: Line;
    private readonly lines = new Map<Line, HTMLElement>();
    private readonly seenWhispers = new WeakSet<Line>();
    private nextFade = Infinity;
    private blockedCount = 0;

    private recentWhisperPeers: string[] = [];
    private completion: CompletionContext = { mode: "none" };
    private suggestButtons: HTMLButtonElement[] = [];
    private activeIndex = 0;
    private dismissedValue: string | null = null;
    private lastPeersRequestAt = 0;
    private lastPeersRevision = -1;
    private cachedSquadView: SquadView | null = null;
    private lastSquadFetchAt = 0;
    private squadFetching = false;
    private lastInviteResult?: WorldState["squadInviteResult"];
    private pendingAcceptFrom: string | null = null;
    private readonly updateViewportInset = (): void => {
        if (this.input.hidden || typeof window === "undefined" || !window.visualViewport) {
            setStyle(this.root, "--chat-kb", "0px");
            return;
        }
        const vv = window.visualViewport;
        const inset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
        setStyle(this.root, "--chat-kb", `${inset}px`);
    };

    public constructor(private readonly net: DiepNetClient, private readonly host: RoomChatHost) {
        this.applyLocale();
        noFocus(this.button);
        this.button.addEventListener("click", () => this.open());
        noFocus(this.send);
        this.send.addEventListener("click", () => this.sendText());
        noFocus(this.blockAction);
        this.blockAction.addEventListener("blur", () => this.hideBlock());
        this.blockAction.addEventListener("keydown", (e) => {
            if (e.key === "Escape") this.blockAction.blur();
        });
        window.addEventListener("pointerdown", (e) => {
            if (e.target !== this.blockAction) this.hideBlock();
        });
        noFocus(this.switcher);
        this.switcher.addEventListener("click", () => this.switchChannel());
        noFocus(this.quick);
        this.quick.addEventListener("click", () => this.openPhrases());
        noFocus(this.suggest);
        this.phrases.addEventListener("focus", () => this.host.resetHeld());
        this.phrases.addEventListener("blur", () => {
            this.phrases.hidden = true;
        });
        this.phrases.addEventListener("keydown", (e) => {
            e.stopPropagation();
            if (e.isComposing || e.keyCode === 229 || e.repeat) return;
            if (e.key === "Escape") this.phrases.blur();
            else if (/^[1-8]$/.test(e.key)) this.sendPhrase(Number(e.key));
        });
        this.input.addEventListener("focus", () => {
            this.host.resetHeld();
            this.updateViewportInset();
        });
        this.input.addEventListener("blur", (e) => {
            if (e.relatedTarget instanceof Node && this.suggest.contains(e.relatedTarget)) {
                this.input.focus({ preventScroll: true });
                return;
            }
            this.input.value = "";
            this.input.hidden = true;
            this.button.hidden = false;
            this.switcher.hidden = true;
            this.quick.hidden = !this.touch;
            this.send.hidden = true;
            this.dismissedValue = null;
            this.hideSuggestions();
            setStyle(this.root, "--chat-kb", "0px");
            this.log.scrollTop = this.log.scrollHeight;
        });
        if (typeof window !== "undefined" && window.visualViewport) {
            window.visualViewport.addEventListener("resize", this.updateViewportInset);
            window.visualViewport.addEventListener("scroll", this.updateViewportInset);
        }
        // maxlength counts UTF-16 units and could reject half a line of emoji.
        const limit = () => {
            const max = this.input.value.startsWith("/")
                ? CHAT_MAX_CODE_POINTS + COMMAND_INPUT_EXTRA
                : CHAT_MAX_CODE_POINTS;
            const clamped = clampCodePoints(this.input.value, max);
            if (clamped !== this.input.value) this.input.value = clamped;
            if (this.dismissedValue !== null && this.input.value !== this.dismissedValue) {
                this.dismissedValue = null;
            }
            this.refreshSuggestions();
        };
        this.input.addEventListener("input", (e) => {
            if (!(e instanceof InputEvent && e.isComposing)) limit();
        });
        this.input.addEventListener("compositionend", limit);
        this.input.addEventListener("keydown", (e) => {
            e.stopPropagation();
            if (e.isComposing || e.keyCode === 229) return;
            const popupOpen = !this.suggest.hidden && this.suggestButtons.length > 0;
            if (popupOpen && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                e.preventDefault();
                this.moveSelection(e.key === "ArrowDown" ? 1 : -1);
                return;
            }
            if (e.key === "Tab") {
                e.preventDefault();
                if (e.repeat) return;
                if (this.input.value.startsWith("/")) {
                    if (popupOpen) {
                        this.acceptCompletion(this.activeIndex);
                    } else {
                        this.dismissedValue = null;
                        this.refreshSuggestions();
                        if (!this.suggest.hidden && this.suggestButtons.length > 0) {
                            this.acceptCompletion(this.activeIndex);
                        }
                    }
                } else {
                    this.switchChannel();
                }
                return;
            }
            if (e.key === "Escape") {
                e.preventDefault();
                if (e.repeat) return;
                if (popupOpen) {
                    this.dismissedValue = this.input.value;
                    this.hideSuggestions();
                } else {
                    this.input.blur();
                }
                return;
            }
            if (e.key !== "Enter") return;
            e.preventDefault();
            if (e.repeat) return;
            this.sendText();
        });
    }

    public get isOpen(): boolean {
        return !this.input.hidden || !this.phrases.hidden;
    }

    private currentMode(): ChatMode {
        if (this.inLobby) return "lobby";
        const { state } = this.net;
        if (isSpiralRoom(state)) return "spiral";
        if (state.serverGamemode === "sandbox") return "sandbox";
        const zone = resolveZoneId(state.serverGamemode);
        if (zone && EXPEDITION.solo.includes(zone)) return "colosseum";
        if (zone) return "coop";
        return "sandbox";
    }

    private currentPlayerName(): string {
        return this.net.state.getPlayer()?.name || this.host.playerName() || "";
    }

    private localFeedback(text: string, tone: "info" | "ok" | "error"): void {
        this.net.state.pushLocalLine(text, tone, performance.now());
    }

    private rememberWhisperPeer(name: string): void {
        if (!name) return;
        this.recentWhisperPeers = [name, ...this.recentWhisperPeers.filter((n) => n !== name)];
    }

    public startWhisperTo(peerName: string): void {
        if (!peerName || this.root.hidden) return;
        this.hideBlock();
        this.open(`/whisper ${formatNameArg(peerName)} `);
    }

    private collectCandidates(): PlayerCandidate[] {
        const selfName = this.currentPlayerName();
        const selfId = account?.id ?? "";
        const selfKey = this.net.state.camera?.playerKey ?? 0;
        const result: PlayerCandidate[] = [];
        const seen = new Set<string>();
        const push = (name: string, group: PlayerCandidate["group"], zone?: string) => {
            const clean = name.trim();
            if (!clean || seen.has(clean)) return;
            seen.add(clean);
            result.push(zone ? { name: clean, group, zone } : { name: clean, group });
        };

        // 1. Teammates (from live zone markers, away list, and cached HTTP SquadView including at-home/dead mates).
        const squad = this.net.state.squad;
        if (squad?.active) {
            for (const m of squad.markers) push(m.name, "squad");
            for (const m of squad.away) push(m.name, "squad", m.zone);
            if (this.cachedSquadView) {
                for (const m of this.cachedSquadView.members) {
                    if (m.id === selfId) continue;
                    push(m.name, "squad", m.inZone ?? undefined);
                }
            }
        }

        // 2. Recent whisper peers (most recent first).
        for (const name of this.recentWhisperPeers) {
            if (name !== selfName) push(name, "recent");
        }

        // 3. Same-room / zone players (visible tanks first, then server room list, scoreboard, recent room chat).
        for (const e of this.net.state.entityList) {
            if (
                (e.mask & ComponentBit.Name) === 0 ||
                (e.nameFlags & NameFlags.hiddenName) !== 0 ||
                e.parentKey !== 0 ||
                e.key === selfKey ||
                e.sides <= 0 ||
                e.sides === 2 ||
                e.renderOpacity <= 0.3 ||
                e.name.startsWith("mob:") ||
                e.name.startsWith("dummy:") ||
                e.name.startsWith("ground:") ||
                e.name.startsWith("glow:") ||
                e.name.startsWith("pit:")
            ) continue;
            push(e.name, "room");
        }
        const peers = this.net.state.chatPeers;
        if (peers) {
            for (const name of peers.room) push(name, "room");
        }
        const arena = this.net.state.arena;
        if (arena && arena.scoreboardAmount > 0) {
            const count = Math.min(10, arena.scoreboardAmount);
            for (let i = 0; i < count; i++) {
                const name = arena.scoreboardNames[i];
                if (name && name !== selfName) push(name, "room");
            }
        }
        const msgs = this.net.state.chatMessages;
        for (let i = msgs.length - 1; i >= 0; i--) {
            const m = msgs[i];
            if (m.system || m.local || !m.name || m.name === selfName || blockedNames.has(m.name)) continue;
            if (m.channel === ChatChannel.Room) push(m.name, "room");
        }

        // 4. Other zones (server peer directory + recent world speakers).
        if (peers) {
            for (const other of peers.other) push(other.name, "other", other.zone);
        }
        for (let i = msgs.length - 1; i >= 0; i--) {
            const m = msgs[i];
            if (m.system || m.local || !m.name || m.name === selfName || blockedNames.has(m.name)) continue;
            if (m.channel === ChatChannel.World) push(m.name, "other");
        }

        return result;
    }

    private maybeRefreshPeersAndSquad(now: number, needPlayers: boolean): void {
        if (this.inSquad && !this.squadFetching && now - this.lastSquadFetchAt >= SQUAD_VIEW_REFRESH_MS) {
            this.squadFetching = true;
            this.lastSquadFetchAt = now;
            void requestSquad({ action: "read" })
                .then((view) => {
                    this.cachedSquadView = view;
                    if (!this.input.hidden && this.input.value.startsWith("/")) {
                        this.refreshSuggestions(true);
                    }
                })
                .catch(() => {})
                .finally(() => {
                    this.squadFetching = false;
                });
        }
        if (needPlayers && now - this.lastPeersRequestAt >= PEERS_REFRESH_MS) {
            this.lastPeersRequestAt = now;
            this.net.requestChatPeers();
        }
    }

    private itemKey(item: CompletionItem): string {
        return item.kind === "command" ? `c:${item.def.id}` : `p:${item.candidate.name}`;
    }

    private hideSuggestions(): void {
        this.completion = { mode: "none" };
        this.suggestButtons = [];
        this.activeIndex = 0;
        this.suggest.hidden = true;
        this.suggest.replaceChildren();
        toggleClass(this.root, "has-suggest", false);
    }

    private refreshSuggestions(preserveSelection = false): void {
        if (this.input.hidden) {
            this.hideSuggestions();
            return;
        }
        const value = this.input.value;
        if (!value.startsWith("/") || (this.dismissedValue !== null && value === this.dismissedValue)) {
            this.hideSuggestions();
            return;
        }
        const prevKey = preserveSelection && this.completion.mode !== "none"
            ? (() => {
                const cur = this.completion.items[this.activeIndex];
                return cur ? this.itemKey(cur) : "";
            })()
            : "";

        const ctx = { mode: this.currentMode(), inSquad: this.inSquad };
        const candidates = this.collectCandidates();
        const next = computeCompletions(value, ctx, candidates);
        if (next.mode === "player") {
            this.maybeRefreshPeersAndSquad(performance.now(), true);
        } else if (next.mode === "command") {
            this.maybeRefreshPeersAndSquad(performance.now(), false);
        }

        if (next.mode === "none" || next.items.length === 0) {
            this.hideSuggestions();
            return;
        }

        this.completion = next;
        let nextIndex = 0;
        if (prevKey) {
            const idx = next.items.findIndex((item) => this.itemKey(item) === prevKey);
            if (idx >= 0) nextIndex = idx;
        }
        this.activeIndex = nextIndex;
        this.renderSuggestions();
    }

    private renderSuggestions(): void {
        if (this.completion.mode === "none") {
            this.hideSuggestions();
            return;
        }
        const items = this.completion.items;
        const buttons: HTMLButtonElement[] = [];
        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            const active = i === this.activeIndex;
            let btn: HTMLButtonElement;
            if (item.kind === "command") {
                const { def } = item;
                const headChildren: (Node | string)[] = [
                    el("span", "ah-suggest-cmd", {}, [`/${def.name}`]),
                ];
                if (def.argsKey) {
                    headChildren.push(el("span", "ah-suggest-args", {}, [t(def.argsKey)]));
                }
                if (def.aliases.length > 0) {
                    headChildren.push(
                        el("span", "ah-suggest-alias", {}, [def.aliases.map((a) => `/${a}`).join(" · ")])
                    );
                }
                btn = el(
                    "button",
                    `ah-suggest-item is-cmd${active ? " is-active" : ""}`,
                    { type: "button", tabindex: "-1", role: "option", "aria-selected": String(active) },
                    [
                        el("div", "ah-suggest-head", {}, headChildren),
                        el("div", "ah-suggest-desc", {}, [t(def.descKey)]),
                    ]
                );
            } else {
                const { candidate } = item;
                const metaText = this.candidateLabel(candidate);
                btn = el(
                    "button",
                    `ah-suggest-item is-player${active ? " is-active" : ""}`,
                    { type: "button", tabindex: "-1", role: "option", "aria-selected": String(active) },
                    [
                        el("span", "ah-suggest-player", { dir: "auto" }, [candidate.name]),
                        el("span", `ah-suggest-meta is-${candidate.group}`, {}, [metaText]),
                    ]
                );
            }
            noFocus(btn);
            const idx = i;
            btn.addEventListener("pointermove", (e) => {
                if (e.pointerType === "mouse" && this.activeIndex !== idx) {
                    this.setActiveIndex(idx, false);
                }
            });
            btn.addEventListener("click", () => this.acceptCompletion(idx));
            buttons.push(btn);
        }
        this.suggestButtons = buttons;
        this.suggest.replaceChildren(...buttons);
        this.suggest.hidden = false;
        toggleClass(this.root, "has-suggest", true);
        this.scrollActiveIntoView();
    }

    private candidateLabel(c: PlayerCandidate): string {
        if (c.group === "squad") {
            const z = c.zone && c.zone !== resolveZoneId(this.net.state.serverGamemode) ? formatZoneShort(c.zone) : "";
            return z ? `${t("chat.peer.squad")} · ${z}` : t("chat.peer.squad");
        }
        if (c.group === "recent") return t("chat.peer.recent");
        if (c.group === "room") return t(this.net.state.zone ? "chat.peer.zone" : "chat.peer.room");
        return formatZoneShort(c.zone) || t("chat.peer.otherZone");
    }

    private setActiveIndex(index: number, scroll: boolean): void {
        if (!this.suggestButtons.length) return;
        const prev = this.suggestButtons[this.activeIndex];
        if (prev) {
            prev.classList.remove("is-active");
            prev.setAttribute("aria-selected", "false");
        }
        this.activeIndex = ((index % this.suggestButtons.length) + this.suggestButtons.length) % this.suggestButtons.length;
        const cur = this.suggestButtons[this.activeIndex];
        if (cur) {
            cur.classList.add("is-active");
            cur.setAttribute("aria-selected", "true");
            if (scroll) this.scrollActiveIntoView();
        }
    }

    private scrollActiveIntoView(): void {
        const active = this.suggestButtons[this.activeIndex];
        if (active && typeof active.scrollIntoView === "function") {
            active.scrollIntoView({ block: "nearest" });
        }
    }

    private moveSelection(delta: number): void {
        this.setActiveIndex(this.activeIndex + delta, true);
    }

    private acceptCompletion(index: number): void {
        const applied = applyCompletion(this.input.value, this.completion, index);
        if (!applied) return;
        this.dismissedValue = null;
        this.input.value = applied.value;
        this.input.focus({ preventScroll: true });
        this.input.setSelectionRange(applied.value.length, applied.value.length);
        if (applied.closePopup) {
            this.dismissedValue = applied.value;
            this.hideSuggestions();
        } else {
            this.refreshSuggestions();
        }
    }

    private sendText(): void {
        const raw = this.input.value;
        const text = raw.trim();
        this.input.blur();
        if (!text) return;
        if (text.startsWith("/")) {
            this.executeSlashCommand(text);
            return;
        }
        this.net.sendChat({ channel: this.channel, kind: ChatKind.Text, text: clampCodePoints(text, CHAT_MAX_CODE_POINTS) });
    }

    private executeSlashCommand(line: string): void {
        const body = line.slice(1);
        const ws = body.search(/\s/);
        const cmdToken = ws === -1 ? body : body.slice(0, ws);
        const rest = ws === -1 ? "" : body.slice(ws);

        if (!cmdToken) {
            this.localFeedback(t("chat.cmd.err.empty"), "error");
            return;
        }
        const def = findChatCommand(cmdToken);
        if (!def) {
            this.localFeedback(t("chat.cmd.err.unknown", { cmd: `/${cmdToken}` }), "error");
            return;
        }
        const ctx = { mode: this.currentMode(), inSquad: this.inSquad };
        if (!isCommandAvailable(def, ctx)) {
            this.localFeedback(t(unavailableReasonKey(def, ctx)), "error");
            return;
        }

        switch (def.id) {
            case "help":
                if (rest.trim()) return this.localFeedback(t(def.usageKey), "error");
                this.runHelp(ctx);
                return;
            case "room":
                this.runChannelCommand(ChatChannel.Room, rest);
                return;
            case "squad":
                if (!this.inSquad) return this.localFeedback(t("chat.cmd.err.notInSquad"), "error");
                this.runChannelCommand(ChatChannel.Squad, rest);
                return;
            case "world":
                this.runChannelCommand(ChatChannel.World, rest);
                return;
            case "whisper":
                this.runWhisper(def, rest);
                return;
            case "reply":
                this.runReply(def, rest);
                return;
            case "squad-invite":
                this.runSquadInvite(def, rest);
                return;
            case "squad-accept":
                if (rest.trim()) return this.localFeedback(t(def.usageKey), "error");
                this.runSquadAnswer(true);
                return;
            case "squad-decline":
                if (rest.trim()) return this.localFeedback(t(def.usageKey), "error");
                this.runSquadAnswer(false);
                return;
            case "squad-join":
                this.runSquadJoin(def, rest);
                return;
            case "squad-leave":
                if (rest.trim()) return this.localFeedback(t(def.usageKey), "error");
                void this.runSquadLeave();
                return;
            case "squad-kick":
                this.runSquadKick(def, rest);
                return;
            case "squad-code":
                if (rest.trim()) return this.localFeedback(t(def.usageKey), "error");
                void this.runSquadCode();
                return;
        }
    }

    private runHelp(ctx: { mode: ChatMode; inSquad: boolean }): void {
        const list = availableCommands(ctx);
        const sep = getLocale() === "zh-CN" ? "、" : ", ";
        const formatCmd = (def: ChatCommandDef): string =>
            def.aliases.length > 0
                ? `/${def.name} (${def.aliases.map((a) => `/${a}`).join(", ")})`
                : `/${def.name}`;
        const squadCmds = list.filter((c) => c.id.startsWith("squad-") || c.id === "squad");
        const chatCmds = list.filter((c) => !c.id.startsWith("squad-") && c.id !== "squad");
        if (squadCmds.length > 0) {
            this.localFeedback(t("chat.cmd.helpSquad", { list: squadCmds.map(formatCmd).join(sep) }), "info");
        }
        if (chatCmds.length > 0) {
            this.localFeedback(t("chat.cmd.helpChat", { list: chatCmds.map(formatCmd).join(sep) }), "info");
        }
        this.localFeedback(t("chat.cmd.helpHint"), "info");
    }

    private runChannelCommand(targetChannel: PublicChatChannelValue, rest: string): void {
        const text = clampCodePoints(rest.trim(), CHAT_MAX_CODE_POINTS).trimEnd();
        if (!text) {
            this.channel = targetChannel;
            this.updateChannel();
            this.localFeedback(t("chat.cmd.ok.channelSwitched", { channel: this.channelLabel(targetChannel) }), "ok");
            return;
        }
        this.net.sendChat({ channel: targetChannel, kind: ChatKind.Text, text });
    }

    private runWhisper(def: ChatCommandDef, rest: string): void {
        const candidateNames = this.collectCandidates().map((c) => c.name);
        const parsed = parseWhisperArgs(rest, candidateNames);
        if (!parsed.ok) {
            this.localFeedback(
                t(parsed.reason === "unclosed" ? "chat.cmd.err.unclosedQuote" : def.usageKey),
                "error",
            );
            return;
        }
        const text = clampCodePoints(parsed.text, CHAT_MAX_CODE_POINTS).trimEnd();
        if (!text) {
            this.localFeedback(t(def.usageKey), "error");
            return;
        }
        if (!this.net.sendWhisper(parsed.target, text)) {
            this.localFeedback(t("chat.cmd.err.disconnected"), "error");
        }
    }

    private runReply(def: ChatCommandDef, rest: string): void {
        const text = clampCodePoints(rest.trim(), CHAT_MAX_CODE_POINTS).trimEnd();
        if (!text) {
            this.localFeedback(t(def.usageKey), "error");
            return;
        }
        const peer = this.recentWhisperPeers[0];
        if (!peer) {
            this.localFeedback(t("chat.cmd.err.noReplyTarget"), "error");
            return;
        }
        if (!this.net.sendWhisper(peer, text)) {
            this.localFeedback(t("chat.cmd.err.disconnected"), "error");
        }
    }

    private runSquadInvite(def: ChatCommandDef, rest: string): void {
        const parsed = parseSingleNameArg(rest);
        if (!parsed.ok) {
            this.localFeedback(
                t(parsed.reason === "unclosed" ? "chat.cmd.err.unclosedQuote" : def.usageKey),
                "error",
            );
            return;
        }
        if (!this.net.inviteToSquadByName(parsed.name)) {
            this.localFeedback(t("chat.cmd.err.disconnected"), "error");
        }
    }

    private runSquadAnswer(accept: boolean): void {
        const answered = this.host.answerSquadInvite(accept);
        if (!answered) {
            this.localFeedback(t("chat.cmd.err.noInvite"), "error");
            return;
        }
        const name = answered.from || t("hud.unnamed");
        if (!accept) {
            this.localFeedback(t("chat.cmd.ok.declined", { name }), "ok");
        } else {
            this.pendingAcceptFrom = name;
        }
    }

    private runSquadJoin(def: ChatCommandDef, rest: string): void {
        const parts = rest.trim().split(/\s+/).filter(Boolean);
        if (parts.length !== 1) {
            this.localFeedback(t(def.usageKey), "error");
            return;
        }
        const code = normalizeSandboxRoomCode(parts[0]);
        if (!isValidSandboxRoomCode(code)) {
            this.localFeedback(t("chat.cmd.err.invalidCode"), "error");
            return;
        }
        void this.performSquadJoin(code);
    }

    private async performSquadJoin(code: string): Promise<void> {
        try {
            const current = await requestSquad({ action: "read" });
            if (current) {
                this.cachedSquadView = current;
                this.localFeedback(t("chat.cmd.err.alreadyInSquad"), "error");
                return;
            }
            const view = await requestSquad({ action: "join", name: this.currentPlayerName(), code });
            this.cachedSquadView = view;
            this.net.refreshGear();
            this.localFeedback(t("chat.cmd.ok.joined", { code }), "ok");
        } catch (err) {
            const msg = err instanceof Error ? err.message : "";
            if (msg === "squadFull") this.localFeedback(t("squad.full"), "error");
            else if (msg === "squadInvalid") this.localFeedback(t("chat.cmd.err.codeNotFound"), "error");
            else this.localFeedback(errorText(err), "error");
        }
    }

    private async runSquadLeave(): Promise<void> {
        try {
            const current = await requestSquad({ action: "read" });
            if (!current) {
                this.cachedSquadView = null;
                this.localFeedback(t("chat.cmd.err.notInSquad"), "error");
                return;
            }
            await requestSquad({ action: "leave" });
            this.cachedSquadView = null;
            this.net.refreshGear();
            this.localFeedback(t("squad.leftYou"), "ok");
        } catch (err) {
            this.localFeedback(errorText(err), "error");
        }
    }

    private runSquadKick(def: ChatCommandDef, rest: string): void {
        const parsed = parseSingleNameArg(rest);
        if (!parsed.ok) {
            this.localFeedback(
                t(parsed.reason === "unclosed" ? "chat.cmd.err.unclosedQuote" : def.usageKey),
                "error",
            );
            return;
        }
        void this.performSquadKick(parsed.name);
    }

    private async performSquadKick(targetName: string): Promise<void> {
        try {
            const view = await requestSquad({ action: "read" });
            this.cachedSquadView = view;
            if (!view) {
                this.localFeedback(t("chat.cmd.err.notInSquad"), "error");
                return;
            }
            const selfId = account?.id ?? "";
            if (view.members[0]?.id !== selfId) {
                this.localFeedback(t("chat.cmd.err.notLeader"), "error");
                return;
            }
            const matches = view.members.filter((m) => m.id !== selfId && m.name === targetName);
            if (matches.length > 1) {
                this.localFeedback(t("chat.cmd.err.duplicateName", { name: targetName }), "error");
                return;
            }
            if (matches.length === 0) {
                const selfMember = view.members.find((m) => m.id === selfId);
                if (selfMember && selfMember.name === targetName) {
                    this.localFeedback(t("chat.cmd.err.kickSelf"), "error");
                } else {
                    this.localFeedback(t("chat.cmd.err.memberNotFound", { name: targetName }), "error");
                }
                return;
            }
            const next = await requestSquad({ action: "kick", id: matches[0].id });
            this.cachedSquadView = next;
            this.net.refreshGear();
            this.localFeedback(t("chat.cmd.ok.kicked", { name: targetName }), "ok");
        } catch (err) {
            this.localFeedback(errorText(err), "error");
        }
    }

    private async runSquadCode(): Promise<void> {
        try {
            const view = await requestSquad({ action: "read" });
            this.cachedSquadView = view;
            if (!view) {
                this.localFeedback(t("chat.cmd.err.notInSquad"), "error");
                return;
            }
            this.localFeedback(t("chat.cmd.ok.squadCode", { code: view.code }), "ok");
        } catch (err) {
            this.localFeedback(errorText(err), "error");
        }
    }

    private consumeInviteResult(): void {
        const result = this.net.state.squadInviteResult;
        if (result === this.lastInviteResult) return;
        this.lastInviteResult = result;
        if (!result) return;

        if (this.pendingAcceptFrom !== null && !result.byName) {
            const from = result.name || this.pendingAcceptFrom || t("hud.unnamed");
            this.pendingAcceptFrom = null;
            if (result.outcome === "accepted") {
                this.localFeedback(t("chat.cmd.ok.accepted", { name: from }), "ok");
            } else {
                this.localFeedback(this.inviteOutcomeText(result.outcome, from), "error");
            }
            return;
        }
        if (!result.byName) return;
        const name = result.name || t("hud.unnamed");
        const ok = result.outcome === "sent" || result.outcome === "accepted";
        this.localFeedback(this.inviteOutcomeText(result.outcome, name), ok ? "ok" : "error");
    }

    private inviteOutcomeText(outcome: SquadInviteOutcome, name: string): string {
        switch (outcome) {
            case "sent": return t("chat.cmd.ok.inviteSent", { name });
            case "accepted": return t("chat.cmd.ok.inviteAccepted", { name });
            case "declined": return t("chat.cmd.err.inviteDeclined", { name });
            case "expired": return t("chat.cmd.err.inviteExpired", { name });
            case "inSquad": return t("chat.cmd.err.targetInSquad", { name });
            case "full": return t("squad.full");
            case "level": return t("squad.levelLimit", { diff: SQUAD.levelDiff });
            case "wait": return t("chat.cmd.err.inviteWait", { name });
            case "gone": return t("chat.cmd.err.inviteGone", { name });
            case "missing": return t("chat.cmd.err.playerMissing", { name });
            case "ambiguous": return t("chat.cmd.err.duplicateName", { name });
            case "self": return t("chat.cmd.err.inviteSelf");
            case "wrongMode": return t("chat.cmd.err.targetWrongMode", { name });
        }
    }

    public openPhrases(): boolean {
        if (this.root.hidden) return false;
        this.phrases.hidden = false;
        this.phrases.focus({ preventScroll: true });
        return true;
    }

    private sendPhrase(phraseId: number): void {
        this.net.sendChat({ channel: this.channel, kind: ChatKind.Phrase, phraseId });
        this.phrases.blur();
    }

    private availableChannels(): readonly PublicChatChannelValue[] {
        return this.inSquad
            ? [ChatChannel.Squad, ChatChannel.Room, ChatChannel.World]
            : [ChatChannel.Room, ChatChannel.World];
    }

    private switchChannel(): void {
        const channels = this.availableChannels();
        const index = channels.indexOf(this.channel);
        this.channel = channels[(index + 1) % channels.length];
        this.updateChannel();
    }

    /** Key that opens the quick phrases, or "" while the player uses it for something else. */
    public setPhrasesKey(label: string): void {
        this.phrasesKey = label;
        setText(this.quickLabel, this.touch ? "" : label);
    }

    private updateChannel(): void {
        setText(this.switcher, this.channelLabel(this.channel));
        this.switcher.className = `ah-chat-chip ah-chat-switcher ol-thin ${channelClass(this.channel)}`;
        this.switcher.title = t("controls.channel");
        this.input.setAttribute("aria-label", this.channelLabel(this.channel));
    }

    public open(prefill?: string): void {
        if (this.root.hidden) return;
        this.button.hidden = true;
        this.switcher.hidden = false;
        this.quick.hidden = this.touch;
        this.send.hidden = !this.touch;
        this.input.hidden = false;
        if (prefill !== undefined) {
            this.input.value = prefill;
            this.dismissedValue = null;
        }
        this.input.focus({ preventScroll: true });
        if (prefill !== undefined) {
            this.input.setSelectionRange(prefill.length, prefill.length);
            this.refreshSuggestions();
        }
        this.updateViewportInset();
        this.log.scrollTop = this.log.scrollHeight;
    }

    public applyLocale(): void {
        setText(this.buttonLabel, t("chat.open"));
        this.button.setAttribute("aria-label", t("controls.chat"));
        this.button.title = t("controls.chat");
        this.setPhrasesKey(this.phrasesKey);
        this.quick.title = t("controls.phrases");
        this.quick.setAttribute("aria-label", t("controls.phrases"));
        setText(this.send, t("chat.send"));
        this.send.setAttribute("aria-label", t("chat.send"));
        this.root.setAttribute("aria-label", t("chat.room"));
        this.suggest.setAttribute("aria-label", t("chat.cmd.suggestLabel"));
        this.updateChannel();
        this.input.placeholder = t("chat.placeholder", { limit: CHAT_MAX_CODE_POINTS });

        this.phrasesHead.replaceChildren(
            el("span", "ah-phrases-title ol-thin", {}, [t("chat.phrasesTitle")]),
            el("span", "ah-phrases-hint ol-thin", {}, [t("chat.phrasesHint")])
        );
        this.phrasesGrid.replaceChildren();
        for (let id = 1; id <= 8; id++) {
            const phrase = phraseText(id);
            const card = el("button", "ah-phrase-card", { type: "button", "data-phrase-id": String(id) }, [
                el("kbd", "ah-phrase-key", {}, [String(id)]),
                el("span", "ah-phrase-text ol-thin", {}, [phrase]),
            ]);
            noFocus(card);
            card.addEventListener("click", () => this.sendPhrase(id));
            this.phrasesGrid.append(card);
        }
        this.clearLines();
        if (!this.suggest.hidden) this.renderSuggestions();
    }

    private clearLines(): void {
        this.lines.clear();
        this.log.replaceChildren();
        this.lastMessage = undefined;
        this.nextFade = Infinity;
    }

    private hideBlock(): void {
        window.clearTimeout(this.blockTimer);
        this.blockAction.hidden = true;
    }

    /**
     * Offers to block a player, and right after that to take it back. Only a player who got here by keyboard finds the
     * focus on it: after a click, the next Space or Enter belongs to the game.
     */
    private confirmBlock(name: string, byKeyboard: boolean): void {
        const blocked = blockedNames.has(name);
        setText(this.blockAction, t(blocked ? "chat.unblock" : "chat.block", { name: name || t("hud.unnamed") }));
        this.blockAction.className = `ab ${blocked ? "ab-gray" : "ab-red"} ah-chat-block-btn`;
        this.blockAction.hidden = false;
        window.clearTimeout(this.blockTimer);
        if (byKeyboard) this.blockAction.focus({ preventScroll: true });
        else this.blockTimer = window.setTimeout(() => this.hideBlock(), BLOCK_ACTION_MS);
        this.blockAction.onclick = (e) => {
            setBlocked(name, !blocked);
            this.confirmBlock(name, e.detail === 0);
        };
    }

    private buildLineNode(message: Line): HTMLElement {
        if (message.local) {
            return el("div", `ah-chat-line ol-thin is-local is-local-${message.local}`, {}, [chatText(message)]);
        }
        if (message.channel === ChatChannel.Whisper) {
            const peerName = message.name || t("hud.unnamed");
            let nameNode: HTMLElement;
            if (message.name) {
                nameNode = el("span", "ah-chat-name is-whisper", {
                    role: "button",
                    tabindex: "0",
                    dir: "auto",
                    title: t("chat.whisperClickReply", { name: peerName }),
                }, [peerName]);
                noFocus(nameNode);
                nameNode.addEventListener("click", () => this.startWhisperTo(message.name));
                nameNode.addEventListener("keydown", (e) => {
                    if (e.key !== "Enter" && e.key !== " ") return;
                    e.preventDefault();
                    this.startWhisperTo(message.name);
                });
            } else {
                nameNode = el("span", "ah-chat-name is-system is-whisper", { dir: "auto" }, [peerName]);
            }
            const tpl = t(message.outgoing ? "chat.whisperTo" : "chat.whisperFrom");
            const idx = tpl.indexOf("{name}");
            const before = idx >= 0 ? tpl.slice(0, idx) : "";
            const after = idx >= 0 ? tpl.slice(idx + "{name}".length) : t("chat.separator");
            return el(
                "div",
                `ah-chat-line ol-thin is-whisper ${message.outgoing ? "is-whisper-out" : "is-whisper-in"}`,
                {},
                [before, nameNode, after, chatText(message)]
            );
        }

        const nameText = message.name || t("hud.unnamed");
        let name: HTMLElement;
        if (message.system) {
            name = el("span", "ah-chat-name is-system", { dir: "auto" }, [nameText]);
        } else {
            // Not a <button>, which would never break inside a line
            name = el("span", "ah-chat-name", { role: "button", tabindex: "0", dir: "auto" }, [nameText]);
            noFocus(name);
            name.addEventListener("click", () => this.confirmBlock(message.name, false));
            name.addEventListener("keydown", (e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                this.confirmBlock(message.name, true);
            });
        }
        const node = el("div", "ah-chat-line ol-thin", {}, [name, t("chat.separator"), chatText(message)]);
        if (message.channel === ChatChannel.World || message.channel === ChatChannel.Squad || this.net.state.zone) {
            const tag = `[${this.channelLabel(message.channel)}]`;
            node.prepend(el("span", `ah-chat-tag ${channelClass(message.channel)}`, {}, [tag]), " ");
        }
        return node;
    }

    public update(visible: boolean, now: number, touch: boolean, inLobby = false): void {
        this.inLobby = inLobby;
        if (touch !== this.touch) {
            this.touch = touch;
            this.quick.hidden = touch !== this.input.hidden;
            this.send.hidden = !touch || this.input.hidden;
            this.setPhrasesKey(this.phrasesKey);
        }
        const inSquad = Boolean(this.net.state.squad?.active);
        const isZone = Boolean(this.net.state.zone);
        if (inSquad !== this.inSquad || isZone !== this.isZone) {
            const squadChanged = inSquad !== this.inSquad;
            this.inSquad = inSquad;
            this.isZone = isZone;
            if (!inSquad) this.cachedSquadView = null;
            if (squadChanged && this.channel !== ChatChannel.World) {
                if (this.channel === ChatChannel.Squad && !inSquad) this.input.blur();
                this.channel = inSquad ? ChatChannel.Squad : ChatChannel.Room;
            }
            this.updateChannel();
        }
        if (!visible) {
            if (this.isOpen) this.input.blur();
            this.phrases.blur();
            this.hideBlock();
            if (!this.root.hidden) this.clearLines();
        }
        setShown(this.root, visible);
        if (!visible) return;

        this.consumeInviteResult();
        if (this.net.state.chatPeersRevision !== this.lastPeersRevision) {
            this.lastPeersRevision = this.net.state.chatPeersRevision;
            if (!this.input.hidden && this.input.value.startsWith("/")) {
                this.refreshSuggestions(true);
            }
        }

        if (this.blockedCount !== blockedNames.size) {
            this.blockedCount = blockedNames.size;
            this.clearLines();
        }
        const messages = this.net.state.chatMessages;
        const latest = messages[messages.length - 1];
        const changed = this.lastMessage !== latest;
        if (!changed && now < this.nextFade) return;
        this.lastMessage = latest;
        this.nextFade = Infinity;
        const isBlocked = (message: Line): boolean =>
            !message.system && !message.local && !message.outgoing && blockedNames.has(message.name);
        // Reuse lines so the live region announces only new messages.
        const first = messages.find((message) => !isBlocked(message));
        for (const [message, node] of this.lines) {
            if (message === first) break;
            node.remove();
            this.lines.delete(message);
        }
        for (const message of messages) {
            if (isBlocked(message)) continue;
            if (message.channel === ChatChannel.Whisper && !this.seenWhispers.has(message)) {
                this.seenWhispers.add(message);
                if (message.name) this.rememberWhisperPeer(message.name);
            }
            let node = this.lines.get(message);
            if (!node) {
                node = this.buildLineNode(message);
                this.lines.set(message, node);
                this.log.append(node);
            }
            const fadeAt = message.receivedAtMs + 6000;
            if (now >= fadeAt) node.classList.add("is-old");
            else this.nextFade = Math.min(this.nextFade, fadeAt);
        }
        if (changed) this.log.scrollTop = this.log.scrollHeight;
    }
}
