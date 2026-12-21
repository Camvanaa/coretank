import { CHAT_MAX_CODE_POINTS, ChatChannel, ChatKind, MatchTeam } from "../../../shared/src";
import { t } from "../i18n";
import { chatText, phraseText } from "../i18n/chat";
import type { DiepNetClient } from "../net/client";
import type { WorldState } from "../protocol/state";
import { el, noFocus, setShown, setText } from "../ui/arena/dom";
import { blockedNames, setBlocked } from "../ui/arena/chatBlocks";

type Line = WorldState["chatMessages"][number];

export class RoomChat {
    private channelLabel(channel: number): string {
        if (channel === ChatChannel.Squad) return t("squad.title");
        if (channel === ChatChannel.Team) return t("chat.team");
        return t(this.net.state.zone ? "squad.zone" : "chat.all");
    }
    private readonly log = el("div", "ah-chat-log", { role: "log" });
    private readonly button = el("button", "ah-chat-button touch-chat", { type: "button" });
    private readonly input = el("input", "ah-chat-input", { type: "text", autocomplete: "off", enterkeyhint: "send", hidden: true });
    private readonly switcher = el("button", "ah-chat-button", { type: "button", hidden: true });
    private readonly phrases = el("div", "ah-chat-phrases", { hidden: true, tabindex: -1 });
    private readonly quick = el("button", "ah-chat-button touch-phrases", { type: "button", hidden: true }, ["V"]);
    private readonly send = el("button", "ah-chat-button touch-send", { type: "button", hidden: true });
    private readonly controls = el("div", "ah-chat-controls", {}, [this.button, this.switcher, this.input, this.quick, this.send]);
    private touch = false;
    private readonly blockAction = el("button", "ah-chat-button", { type: "button", hidden: true });
    public readonly root = el("section", "ah-chat", { id: "room-chat", hidden: true }, [this.log, this.blockAction, this.phrases, this.controls]);
    private channel: Line["channel"] = ChatChannel.Room;
    private inMatch = false;
    private lastMessage?: Line;
    private readonly lines = new Map<Line, HTMLElement>();
    private nextFade = Infinity;
    private blockedCount = 0;

    public constructor(private readonly net: DiepNetClient, resetHeld: () => void) {
        this.applyLocale();
        this.button.addEventListener("click", () => this.open());
        noFocus(this.send);
        this.send.addEventListener("click", () => this.sendText());
        this.blockAction.addEventListener("blur", () => { this.blockAction.hidden = true; });
        this.blockAction.addEventListener("keydown", e => {
            if (e.key === "Escape") this.blockAction.blur();
        });
        noFocus(this.switcher);
        this.switcher.addEventListener("click", () => this.switchChannel());
        noFocus(this.quick);
        this.quick.addEventListener("click", () => this.openPhrases());
        this.phrases.addEventListener("focus", resetHeld);
        this.phrases.addEventListener("blur", () => { this.phrases.hidden = true; });
        this.phrases.addEventListener("keydown", e => {
            e.stopPropagation();
            if (e.isComposing || e.keyCode === 229 || e.repeat) return;
            if (e.key === "Escape") this.phrases.blur();
            else if (/^[1-8]$/.test(e.key)) this.sendPhrase(Number(e.key));
        });
        this.input.addEventListener("focus", resetHeld);
        this.input.addEventListener("blur", () => {
            this.input.value = "";
            this.input.hidden = true;
            this.button.hidden = false;
            this.switcher.hidden = true;
            this.quick.hidden = !this.touch;
            this.send.hidden = true;
            this.log.scrollTop = this.log.scrollHeight;
        });
        // maxlength counts UTF-16 units and could reject half a line of emoji.
        const limit = () => {
            const points = Array.from(this.input.value);
            if (points.length > CHAT_MAX_CODE_POINTS) this.input.value = points.slice(0, CHAT_MAX_CODE_POINTS).join("");
        };
        this.input.addEventListener("input", e => {
            if (!(e instanceof InputEvent && e.isComposing)) limit();
        });
        this.input.addEventListener("compositionend", limit);
        this.input.addEventListener("keydown", e => {
            e.stopPropagation();
            if (e.isComposing || e.keyCode === 229) return;
            if (e.key === "Tab" && this.privateChannel) {
                e.preventDefault();
                if (!e.repeat) this.switchChannel();
                return;
            }
            if (e.key !== "Enter" && e.key !== "Escape") return;
            e.preventDefault();
            if (e.repeat) return;
            if (e.key === "Enter") this.sendText();
            else this.input.blur();
        });
    }

    public get isOpen(): boolean { return !this.input.hidden || !this.phrases.hidden; }

    private sendText(): void {
        const text = this.input.value.trim();
        if (text) this.net.sendChat({ channel: this.channel, kind: ChatKind.Text, text });
        this.input.blur();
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

    private privateChannel: Line["channel"] = ChatChannel.Room;

    private switchChannel(): void {
        this.channel = this.channel === ChatChannel.Room ? this.privateChannel : ChatChannel.Room;
        this.updateChannel();
    }

    private updateChannel(): void {
        setText(this.switcher, this.channelLabel(this.channel));
        this.switcher.title = t("controls.channel");
        this.input.setAttribute("aria-label", this.privateChannel ? this.channelLabel(this.channel) : t("chat.room"));
    }

    public open(): void {
        if (this.root.hidden) return;
        this.button.hidden = true;
        this.switcher.hidden = !this.privateChannel;
        this.quick.hidden = this.touch;
        this.send.hidden = !this.touch;
        this.input.hidden = false;
        this.input.focus({ preventScroll: true });
        this.log.scrollTop = this.log.scrollHeight;
    }

    public applyLocale(): void {
        setText(this.button, t("controls.chat"));
        setText(this.quick, this.touch ? t("controls.phrases") : "V");
        setText(this.send, t("chat.send"));
        this.root.setAttribute("aria-label", t("chat.room"));
        this.updateChannel();
        this.input.placeholder = t("chat.placeholder", { limit: CHAT_MAX_CODE_POINTS });
        this.quick.title = t("controls.phrases");
        this.quick.setAttribute("aria-label", t("controls.phrases"));
        this.phrases.replaceChildren();
        for (let id = 1; id <= 8; id++) {
            const button = el("button", "ah-chat-button", { type: "button" }, [`${id} · ${phraseText(id)}`]);
            noFocus(button);
            button.addEventListener("click", () => this.sendPhrase(id));
            this.phrases.append(button);
        }
        this.clearLines();
    }

    private clearLines(): void {
        this.lines.clear();
        this.log.replaceChildren();
        this.lastMessage = undefined;
        this.nextFade = Infinity;
    }

    private confirmBlock(name: string): void {
        const blocked = blockedNames.has(name);
        setText(this.blockAction, t(blocked ? "chat.unblock" : "chat.block", { name: name || t("hud.unnamed") }));
        this.blockAction.hidden = false;
        this.blockAction.focus({ preventScroll: true });
        this.blockAction.onclick = () => {
            setBlocked(name, !blocked);
            this.confirmBlock(name);
        };
    }

    public update(visible: boolean, now: number, touch: boolean): void {
        if (touch !== this.touch) {
            this.touch = touch;
            this.quick.hidden = touch !== this.input.hidden;
            this.send.hidden = !touch || this.input.hidden;
            setText(this.quick, touch ? t("controls.phrases") : "V");
        }
        const inMatch = this.net.state.serverGamemode === "3v3";
        const destination = inMatch ? ChatChannel.Team : this.net.state.squad?.active ? ChatChannel.Squad : ChatChannel.Room;
        if (destination !== this.privateChannel) {
            this.inMatch = inMatch;
            if (this.channel === ChatChannel.Squad && !destination) this.input.blur();
            this.privateChannel = this.channel = destination;
            this.switcher.hidden = !destination || this.input.hidden;
            this.updateChannel();
        }
        if (!visible) {
            if (this.isOpen) this.input.blur();
            this.phrases.blur();
            this.blockAction.blur();
            if (!this.root.hidden) this.clearLines();
        }
        setShown(this.root, visible);
        if (!visible) return;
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
        // Reuse lines so the live region announces only new messages.
        const first = messages.find(message => !blockedNames.has(message.name));
        for (const [message, node] of this.lines) {
            if (message === first) break;
            node.remove();
            this.lines.delete(message);
        }
        for (const message of messages) {
            if (blockedNames.has(message.name)) continue;
            let node = this.lines.get(message);
            if (!node) {
                const name = el("button", "ah-chat-name", { type: "button", dir: "auto" }, [message.name || t("hud.unnamed")]);
                noFocus(name);
                name.addEventListener("click", () => this.confirmBlock(message.name));
                node = el("div", "ah-chat-line", {}, [name, t("chat.separator"), chatText(message)]);
                if (this.inMatch || this.net.state.zone) {
                    node.prepend(el("span", "ah-chat-tag", {}, [`[${this.channelLabel(message.channel)}] `]));
                }
                if (this.inMatch) {
                    const blue = (this.net.state.match?.selfTeam === MatchTeam.Blue) === message.teammate;
                    name.classList.add(blue ? "is-blue" : "is-red");
                }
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
