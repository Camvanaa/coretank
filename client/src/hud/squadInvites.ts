import { SQUAD, type SquadInviteOutcome } from "../../../shared/src/squad";
import { t, type MessageKey } from "../i18n";
import type { DiepNetClient } from "../net/client";
import { ComponentBit, NameFlags } from "../protocol/constants";
import type { ClientEntity } from "../protocol/state";
import type { WorldRenderer } from "../render/world";
import { resolveZoneId } from "../render/zoneTheme";
import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import { el, setShown, setStyle, setText, toggleClass } from "../ui/arena/dom";
import { button } from "../ui/home/parts";
import { zoneName } from "../ui/home/squad";

/** The button over a name goes away by itself, so that it does not stay in the way of a fight. */
const ASK_MS = 8000;
const OUTCOME_MS = 2500;
const HINT_MS = 10_000;
/** Set once the player has clicked a name: he knows. */
const HINT_KEY = "coretank:inviteHint";
/** As far as a mate's marker may be from his tank. */
const MARKER_ERROR = 220;

const OUTCOMES: Readonly<Partial<Record<SquadInviteOutcome, MessageKey>>> = {
    declined: "squad.declined",
    inSquad: "squad.inSquad",
    full: "squad.full",
    wait: "squad.inviteWait",
    gone: "squad.inviteGone",
};

function outcomeText(outcome: SquadInviteOutcome): string | undefined {
    if (outcome === "level") return t("squad.levelLimit", { diff: SQUAD.levelDiff });
    const key = OUTCOMES[outcome];
    return key ? t(key) : undefined;
}

/** What is written over a player's name after he was asked. */
interface Tag {
    readonly name: string;
    readonly node: HTMLElement;
    /** Not yet answered by the server, open, or how it ended. */
    outcome?: SquadInviteOutcome;
    until: number;
}

/** Squad invitations in a zone: a click on another player's name offers to ask him; what he is asked shows at the top. */
export class SquadInvites {
    public readonly root = el("div", "si");

    /** The player whose name was clicked. */
    private asking = 0;
    private askingUntil = 0;
    private readonly ask = button("ab ab-green", () => this.invite());
    private readonly pop = el("div", "si-pop", { hidden: true }, [this.ask]);
    /** By entity key. */
    private readonly tags = new Map<number, Tag>();
    private result?: DiepNetClient["state"]["squadInviteResult"];

    private readonly hint = el("div", "si-hint ol-thin", { hidden: true });
    private hintKnown = false;
    private hintMs = 0;
    private updatedAt = 0;

    private readonly title = el("strong", "ol-thin");
    private readonly info = el("span", "si-sub ol-thin");
    private readonly accept = button("ab ab-green", () => this.answer(true));
    private readonly ignore = button("ab ab-gray", () => this.answer(false));
    private readonly bar = el("i");
    public readonly card = el("section", "si-invite", { role: "alertdialog", hidden: true }, [
        el("div", "si-text", {}, [this.title, this.info]),
        el("div", "si-actions", {}, [this.accept, this.ignore]),
        el("span", "si-bar", {}, [this.bar]),
    ]);
    /** The invitation answered last, and whether its answer may still fail. */
    private answered = 0;
    private accepting = false;

    private readonly point = { x: 0, y: 0 };

    public constructor(
        private readonly net: DiepNetClient,
        private readonly renderer: WorldRenderer,
        /** Writes a line into the chat log. */
        private readonly notice: (text: string) => void
    ) {
        this.root.append(this.pop, this.hint, this.card);
        try { this.hintKnown = window.localStorage.getItem(HINT_KEY) !== null; } catch {}
        this.applyLocale();
    }

    public applyLocale(): void {
        setText(this.accept, t("squad.join"));
        setText(this.ignore, t("squad.ignore"));
        setText(this.hint, t("squad.clickName"));
    }

    // Other players

    private isMate(e: ClientEntity): boolean {
        const { squad } = this.net.state;
        return Boolean(squad?.markers.some((m) => m.name === e.name && Math.hypot(m.x - e.worldX, m.y - e.worldY) < MARKER_ERROR));
    }

    private isStranger(e: ClientEntity, self: number): boolean {
        return (e.mask & ComponentBit.Name) !== 0 && !(e.nameFlags & NameFlags.hiddenName) && e.parentKey === 0 && e.key !== self &&
            e.renderOpacity > 0.3 && !e.name.startsWith("mob:") && !this.isMate(e);
    }

    private hasStranger(): boolean {
        const { state } = this.net;
        if (EXPEDITION.solo.includes(resolveZoneId(state.serverGamemode) ?? "")) return false;
        const self = state.camera?.playerKey ?? 0;
        const list = state.entityList;
        for (let i = 0; i < list.length; i++) {
            if (this.isStranger(list[i], self)) return true;
        }
        return false;
    }

    private get strangers(): ClientEntity[] {
        const { state } = this.net;
        if (EXPEDITION.solo.includes(resolveZoneId(state.serverGamemode) ?? "")) return [];
        const self = state.camera?.playerKey ?? 0;
        return state.entityList.filter((e) => this.isStranger(e, self));
    }

    /** Where the middle of a player's name is on the screen, and its half size. Without a name, the tank stands for it. */
    private nameBox(e: ClientEntity): { x: number; y: number; w: number; h: number } {
        const radius = e.sides === 1 ? e.renderSize : e.renderSize * Math.SQRT2;
        const named = e.name !== "" && this.renderer.config.showNames;
        this.renderer.worldToScreen(e.worldX, named ? e.worldY - 1.5 * radius : e.worldY, this.point);
        const { x, y } = this.point;
        this.renderer.worldToScreen(e.worldX + radius, e.worldY, this.point);
        const r = this.point.x - x;
        // Chinese characters are about twice as wide as Latin letters
        const width = [...e.name].reduce((sum, c) => sum + (c.charCodeAt(0) > 0x2e7f ? 0.4 : 0.23), 0);
        return named ? { x, y, w: Math.max(16, r * width) + 6, h: Math.max(11, r * 0.45) } : { x, y, w: r, h: r };
    }

    private at(x: number, y: number): ClientEntity | undefined {
        return this.strangers.find((e) => {
            const box = this.nameBox(e);
            return Math.abs(x - box.x) <= box.w && Math.abs(y - box.y) <= box.h;
        });
    }

    public isOverName(x: number, y: number): boolean {
        return this.net.state.zone !== undefined && this.at(x, y) !== undefined;
    }

    /** A click or tap into the world, in screen pixels. */
    public click(x: number, y: number): void {
        const key = (this.net.state.zone && this.at(x, y)?.key) || 0;
        this.asking = key === this.asking ? 0 : key;
        if (!key) return;
        this.askingUntil = performance.now() + ASK_MS;
        this.hintKnown = true;
        try { window.localStorage.setItem(HINT_KEY, "1"); } catch {}
    }

    private invite(): void {
        const tank = this.net.state.entityList.find((e) => e.key === this.asking);
        this.asking = 0;
        if (!tank) return;
        this.drop(tank.key);
        const node = el("div", "si-tag ol-thin");
        this.root.prepend(node);
        this.tags.set(tank.key, { name: tank.name, node, until: performance.now() + SQUAD.inviteMs });
        this.net.inviteToSquad(tank.id);
    }

    private drop(key: number): void {
        this.tags.get(key)?.node.remove();
        this.tags.delete(key);
    }

    private receive(): void {
        const { squadInviteResult: result } = this.net.state;
        if (result === this.result) return;
        this.result = result;
        if (!result) return;
        if (result.byName) return;
        const { outcome } = result;
        const text = outcomeText(outcome);
        // The server names the player, and the newest request to one of that name is meant; without a name, the newest at all
        const [key, tag] = [...this.tags].reverse().find(([, { name, outcome: known }]) =>
            (name === result.name || !result.name) && (known === undefined || known === "sent")) ?? [];
        if (!tag) {
            if (this.accepting && text) this.notice(text);
            this.accepting = false;
            return;
        }
        if (outcome !== "sent" && !text) return this.drop(key!);
        tag.outcome = outcome;
        tag.until = result.receivedAtMs + (outcome === "sent" ? SQUAD.inviteMs : OUTCOME_MS);
    }

    // The own invitation

    /** Answers the current unexpired squad invitation (also callable from `/squad-accept` and `/squad-decline`). */
    public answerCurrent(accept: boolean, fromChat = false): { id: number; from: string } | null {
        const { squadInvite } = this.net.state;
        if (!squadInvite || squadInvite.id === this.answered) return null;
        if (squadInvite.leftMs - (performance.now() - squadInvite.receivedAtMs) <= 0) return null;
        this.answered = squadInvite.id;
        this.accepting = accept && !fromChat;
        this.net.answerSquadInvite(squadInvite.id, accept);
        return { id: squadInvite.id, from: squadInvite.from };
    }

    private answer(accept: boolean): void {
        this.answerCurrent(accept, false);
    }

    private updateCard(now: number): void {
        const { squadInvite: invite, serverGamemode } = this.net.state;
        const zone = resolveZoneId(serverGamemode);
        const left = invite && zone && invite.id !== this.answered ? invite.leftMs - (now - invite.receivedAtMs) : 0;
        setShown(this.card, left > 0);
        if (left <= 0) return;
        setText(this.title, t("squad.invitedBy", { name: invite!.from || t("hud.unnamed") }));
        setText(this.info, t("squad.inviteInfo", { zone: zoneName(invite!.zone ?? zone!), count: invite!.members, max: SQUAD.size, sec: Math.ceil(left / 1000) }));
        this.bar.style.transform = `scaleX(${Math.min(1, left / SQUAD.inviteMs).toFixed(4)})`;
    }

    // Each frame

    private place(node: HTMLElement, e: ClientEntity, width: number): void {
        const { x, y, h } = this.nameBox(e);
        const half = node.offsetWidth / 2;
        const left = Math.max(half + 6, Math.min(width - half - 6, x));
        node.style.transform = `translate(${Math.round(left)}px, ${Math.round(Math.max(node.offsetHeight + 6, y - h - 2))}px) translate(-50%, -100%)`;
    }

    /** `playing` while the own tank is alive in a zone, `free` while nothing else stands at the top of the screen. */
    public update(playing: boolean, free: boolean, now: number, width: number): void {
        const { state } = this.net;
        const elapsed = now - this.updatedAt;
        this.updatedAt = now;
        this.receive();
        this.updateCard(now);
        if (!playing || !state.zone || EXPEDITION.solo.includes(resolveZoneId(state.serverGamemode) ?? "")) {
            if (this.tags.size) for (const key of [...this.tags.keys()]) this.drop(key);
            this.asking = 0;
            setShown(this.pop, false);
            setShown(this.hint, false);
            return;
        }

        const tank = (key: number) => state.entityList.find((e) => e.key === key && e.renderOpacity > 0.3);
        for (const [key, tag] of this.tags) {
            if (now >= tag.until) {
                this.drop(key);
                continue;
            }
            const e = tank(key);
            setShown(tag.node, e !== undefined && key !== this.asking);
            if (!e) continue;
            const text = tag.outcome ? outcomeText(tag.outcome) : undefined;
            setText(tag.node, text ?? t("squad.invited", { sec: Math.ceil((tag.until - now) / 1000) }));
            toggleClass(tag.node, "is-bad", text !== undefined);
            this.place(tag.node, e, width);
        }

        const target = this.asking && now < this.askingUntil ? tank(this.asking) : undefined;
        if (!target || this.isMate(target)) this.asking = 0;
        setShown(this.pop, this.asking !== 0);
        const full = (state.squad?.size ?? 0) >= SQUAD.size;
        if (this.asking) {
            const open = this.tags.get(this.asking);
            this.ask.disabled = full || open !== undefined;
            setText(this.ask, full ? t("squad.full") : open ? t("squad.invited", { sec: Math.ceil((open.until - now) / 1000) }) : t("squad.invite"));
            this.place(this.pop, target!, width);
        }

        const hint = !this.hintKnown && this.hintMs < HINT_MS && free && !full && this.card.hidden && this.hasStranger();
        if (hint) this.hintMs += Math.min(100, elapsed);
        setShown(this.hint, hint);
    }
}
