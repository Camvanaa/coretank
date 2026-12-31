import { CHAT_MAX_CODE_POINTS, ChatChannel, ChatKind, type ChatChannelValue } from "../../../shared/src";
import { t } from "../i18n";
import { chatText, phraseText } from "../i18n/chat";
import type { DiepNetClient } from "../net/client";
import type { WorldState } from "../protocol/state";
import { el, noFocus, setShown, setText, withIcon } from "../ui/arena/dom";
import { ICONS } from "../ui/arena/icons";
import { blockedNames, setBlocked } from "../ui/arena/chatBlocks";

type Line = WorldState["chatMessages"][number];

/** How long "Block" and then "Unblock" stay after a click without being used. */
const BLOCK_ACTION_MS = 6000;

function channelClass(channel: number): string {
    if (channel === ChatChannel.Squad) return "is-squad";
    if (channel === ChatChannel.World) return "is-world";
    return "is-room";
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
        this.controls,
    ]);
    /** The log and the buttons separately, so a panel over one of them does not hide the other. */
    public readonly parts: readonly HTMLElement[] = [this.log, this.controls];

    private channel: ChatChannelValue = ChatChannel.Room;
    private inSquad = false;
    private isZone = false;
    private lastMessage?: Line;
    private readonly lines = new Map<Line, HTMLElement>();
    private nextFade = Infinity;
    private blockedCount = 0;

    public constructor(private readonly net: DiepNetClient, resetHeld: () => void) {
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
        this.phrases.addEventListener("focus", resetHeld);
        this.phrases.addEventListener("blur", () => {
            this.phrases.hidden = true;
        });
        this.phrases.addEventListener("keydown", (e) => {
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
            if (points.length > CHAT_MAX_CODE_POINTS) {
                this.input.value = points.slice(0, CHAT_MAX_CODE_POINTS).join("");
            }
        };
        this.input.addEventListener("input", (e) => {
            if (!(e instanceof InputEvent && e.isComposing)) limit();
        });
        this.input.addEventListener("compositionend", limit);
        this.input.addEventListener("keydown", (e) => {
            e.stopPropagation();
            if (e.isComposing || e.keyCode === 229) return;
            if (e.key === "Tab") {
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

    public get isOpen(): boolean {
        return !this.input.hidden || !this.phrases.hidden;
    }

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

    private availableChannels(): readonly ChatChannelValue[] {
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

    public open(): void {
        if (this.root.hidden) return;
        this.button.hidden = true;
        this.switcher.hidden = false;
        this.quick.hidden = this.touch;
        this.send.hidden = !this.touch;
        this.input.hidden = false;
        this.input.focus({ preventScroll: true });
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

    public update(visible: boolean, now: number, touch: boolean): void {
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
        const isBlocked = (message: Line): boolean => !message.system && blockedNames.has(message.name);
        // Reuse lines so the live region announces only new messages.
        const first = messages.find((message) => !isBlocked(message));
        for (const [message, node] of this.lines) {
            if (message === first) break;
            node.remove();
            this.lines.delete(message);
        }
        for (const message of messages) {
            if (isBlocked(message)) continue;
            let node = this.lines.get(message);
            if (!node) {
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
                node = el("div", "ah-chat-line ol-thin", {}, [name, t("chat.separator"), chatText(message)]);
                if (message.channel === ChatChannel.World || message.channel === ChatChannel.Squad || this.net.state.zone) {
                    const tag = `[${this.channelLabel(message.channel)}]`;
                    node.prepend(el("span", `ah-chat-tag ${channelClass(message.channel)}`, {}, [tag]), " ");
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
