import type { LoadoutStore } from "../../hangar/store";
import { noviceLimits, t, type MessageKey } from "../../i18n";
import type { DiepNetClient } from "../../net/client";
import { el, noFocus, setShown, setText, toggleClass, withIcon } from "./dom";
import { ICONS } from "./icons";

const COUNT_REFRESH_MS = 5000;
const NOVICE = "ffa-novice";
const OPEN = "ffa";

export const isFfaMode = (mode: string): boolean => mode === OPEN || mode === NOVICE;

interface RoomCard {
    readonly root: HTMLButtonElement;
    readonly name: HTMLElement;
    readonly count: HTMLElement;
    readonly level: HTMLElement;
    readonly rarity: HTMLElement;
}

/**
 * The two FFA rooms on the home screen, shown while FFA is the selected mode. Each Novice condition turns into the
 * reason when the active loadout breaks it, so the card keeps its size while the player flips through loadouts.
 */
export class FfaRooms {
    public readonly root: HTMLElement;
    private readonly cards: Record<string, RoomCard>;
    /** The room picked last; the FFA button returns to it. */
    private picked?: string;
    private refreshAt = 0;
    private joined = "";

    public constructor(
        private readonly net: DiepNetClient,
        private readonly loadouts: LoadoutStore,
        private readonly onConnect: () => void
    ) {
        this.cards = { [NOVICE]: this.createCard(NOVICE), [OPEN]: this.createCard(OPEN) };
        this.root = el("div", "ah-ffa-rooms", { role: "group" }, Object.values(this.cards).map((card) => card.root));
        this.root.hidden = true;
    }

    /** Where the FFA button leads: the room picked last, unless the active loadout may not enter it. */
    public get target(): string {
        if (isFfaMode(this.net.currentGamemode)) return this.net.currentGamemode;
        return this.picked === NOVICE && !this.loadouts.noviceBlock() ? NOVICE : OPEN;
    }

    private createCard(mode: string): RoomCard {
        const name = el("span", "ah-room-name ol");
        const count = el("span", "ah-room-count ol-thin");
        const level = el("span", "ah-room-rule");
        const rarity = el("span", "ah-room-rule");
        const root = el("button", "ah-room", { type: "button", "data-ffa-room": mode }, [
            el("span", "ah-room-head", {}, [name, withIcon(el("span", "ah-room-online", {}, [count]), ICONS.person)]),
            level,
            rarity,
        ]);
        noFocus(root);
        root.addEventListener("click", () => {
            this.picked = mode;
            this.connect(mode);
        });
        return { root, name, count, level, rarity };
    }

    private connect(mode: string): void {
        if (this.net.currentGamemode === mode && this.net.status !== "disconnected") return;
        this.net.connect(mode, "");
        this.onConnect();
    }

    /** Each frame while the home screen shows. */
    public update(now: number): void {
        const mode = this.net.currentGamemode;
        setShown(this.root, isFfaMode(mode));
        if (!isFfaMode(mode)) return;
        this.picked ??= mode;

        const block = this.loadouts.noviceBlock();
        // A player who switches to a loadout that Novice does not take would only be refused there
        if (block && mode === NOVICE) {
            this.connect(OPEN);
            return;
        }

        // Joining a room changes its count
        const joined = this.net.state.accepted ? mode : "";
        if (now >= this.refreshAt || joined !== this.joined) {
            this.joined = joined;
            this.refreshAt = now + COUNT_REFRESH_MS;
            void this.net.reloadFfaRooms();
        }

        this.root.setAttribute("aria-label", t("ffa.rooms"));
        const limits = noviceLimits();
        const rule = (node: HTMLElement, broken: boolean, ok: MessageKey, over: MessageKey): void => {
            setText(node, t(broken ? over : ok, limits));
            toggleClass(node, "is-broken", broken);
        };
        for (const [id, card] of Object.entries(this.cards)) {
            const novice = id === NOVICE;
            const blocked = novice && block !== null;
            setText(card.name, t(novice ? "ffa.novice" : "ffa.open"));
            const players = this.net.ffaRooms.find((room) => room.gamemode === id)?.players;
            setText(card.count, players === undefined ? "–" : String(players));
            const online = players === undefined ? "" : players === 1 ? t("zone.onlineOne") : t("zone.online", { count: players });
            if (card.root.title !== online) card.root.title = online;
            rule(card.level, blocked && block.level, novice ? "ffa.levelOk" : "ffa.anyLevel", "ffa.levelOver");
            rule(card.rarity, blocked && block.rarity, novice ? "ffa.rarityOk" : "ffa.anyRarity", "ffa.rarityOver");
            if (card.root.disabled !== blocked) card.root.disabled = blocked;
            const pressed = String(mode === id);
            if (card.root.getAttribute("aria-pressed") !== pressed) card.root.setAttribute("aria-pressed", pressed);
        }
    }
}
