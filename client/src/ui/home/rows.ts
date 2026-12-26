import { SANDBOX_ROOM_CODE_LENGTH, normalizeSandboxRoomCode } from "../../../../shared/src";
import { EXPEDITION } from "../../../../shared/src/catalog/expedition";
import type { ZoneId } from "../../../../shared/src/layeredMap";
import type { SquadZone } from "../../../../shared/src/squad";
import type { LoadoutStore } from "../../hangar/store";
import { isSoloZone } from "../../hud/colosseum";
import { copyTextWithFallback } from "../../hud/sandboxToolbar";
import { noviceLimits, t } from "../../i18n";
import type { DiepNetClient } from "../../net/client";
import { ZONE_THEMES } from "../../render/zoneTheme";
import { el, setShown, setStyle, setText, toggleClass } from "../arena/dom";
import { SILHOUETTES } from "../arena/icons";
import { button, icon, setPlaceholder } from "./parts";
import { zoneName } from "./squad";

const NOVICE = "ffa-novice";
const OPEN = "ffa";
const COPIED_MS = 1800;

export type Mode = "expedition" | "ffa" | "3v3" | "sandbox";
export const MODES: readonly Mode[] = ["expedition", "ffa", "3v3", "sandbox"];

export function modeOf(gamemode: string): Mode {
    if (gamemode.startsWith("expedition/")) return "expedition";
    if (gamemode === OPEN || gamemode === NOVICE) return "ffa";
    return gamemode === "3v3" ? "3v3" : "sandbox";
}

/** What a mode still has to know, in the one row under the mode buttons. Every row has the same height. */
interface ModeRow {
    readonly root: HTMLElement;
    applyLocale(): void;
    /** Each frame while its mode is selected. */
    update(gamemode: string, now: number): void;
}

export class ZoneRow implements ModeRow {
    private readonly startLabel = el("span", "hm-start-text ol-thin");
    private readonly startBtn = button("hm-zone-btn hm-start-btn", () => this.openPicker(), [
        icon(SILHOUETTES.pin, "hm-start-ico"),
        this.startLabel,
        icon(SILHOUETTES.chevRight, "hm-start-more"),
    ]);
    private readonly soloLabel = el("span", "ol-thin");
    private readonly soloBtn = button("hm-zone-btn hm-solo-btn", () => this.select("expedition/colosseum"), [this.soloLabel]);
    public readonly root = el("div", "hm-row is-zones", { role: "group" }, [this.startBtn, this.soloBtn]);
    /** The zone chosen last (co-op or Colosseum); the Expedition mode button returns to it. */
    public zone: SquadZone = EXPEDITION.enabled[0];
    /** The last chosen co-op zone, used to tint and focus the starting-point chip even while Colosseum is active. */
    public coopZone: ZoneId = EXPEDITION.enabled.find((id) => !isSoloZone(id)) ?? "fields";

    public constructor(
        private readonly select: (gamemode: string) => void,
        private readonly openPicker: () => void,
        private readonly getStartLabel: (zone: ZoneId) => string
    ) {
        this.soloBtn.dataset.zoneId = "colosseum";
        setStyle(this.soloBtn, "--zc", ZONE_THEMES.colosseum.accent);
        setStyle(this.soloBtn, "--zd", ZONE_THEMES.colosseum.accentDark);
    }

    public applyLocale(): void {
        this.root.setAttribute("aria-label", t("squad.zone"));
        setText(this.soloLabel, zoneName("colosseum"));
        this.startBtn.title = t("map.chooseStart");
    }

    public update(gamemode: string): void {
        if (gamemode.startsWith("expedition/")) {
            const id = gamemode.slice("expedition/".length) as ZoneId;
            if (EXPEDITION.enabled.includes(id)) {
                this.zone = id;
                if (!isSoloZone(id)) this.coopZone = id;
            }
        }
        const soloOn = gamemode === "expedition/colosseum";
        const coopOn = gamemode.startsWith("expedition/") && !soloOn;

        const theme = ZONE_THEMES[this.coopZone];
        this.startBtn.dataset.zoneId = this.coopZone;
        setStyle(this.startBtn, "--zc", theme.accent);
        setStyle(this.startBtn, "--zd", theme.accentDark);
        const label = this.getStartLabel(this.coopZone);
        setText(this.startLabel, label);
        this.startBtn.setAttribute("aria-label", `${t("map.chooseStart")} · ${label}`);
        toggleClass(this.startBtn, "is-on", coopOn);
        this.startBtn.setAttribute("aria-pressed", String(coopOn));

        toggleClass(this.soloBtn, "is-on", soloOn);
        this.soloBtn.setAttribute("aria-pressed", String(soloOn));
    }
}

export class FfaRow implements ModeRow {
    private readonly noviceLabel = el("span");
    private readonly limit = el("span", "hm-row-badge ol-thin");
    private readonly novice = button("ab hm-sub-btn", () => this.pick(NOVICE), [this.noviceLabel, this.limit]);
    private readonly open = button("ab hm-sub-btn", () => this.pick(OPEN));
    public readonly root = el("div", "hm-row is-ffa", { role: "group" }, [this.novice, this.open]);
    /** The room picked last; the FFA button returns to it. */
    private picked = OPEN;

    public constructor(private readonly select: (gamemode: string) => void, private readonly loadouts: LoadoutStore) {
        this.novice.dataset.ffaRoom = NOVICE;
        this.open.dataset.ffaRoom = OPEN;
    }

    /** Where the FFA button leads: the room picked last, unless the active loadout may not enter it. */
    public get target(): string {
        return this.picked === NOVICE && !this.loadouts.noviceBlock() ? NOVICE : OPEN;
    }

    private pick(room: string): void {
        this.picked = room;
        this.select(room);
    }

    public applyLocale(): void {
        this.root.setAttribute("aria-label", t("ffa.rooms"));
        setText(this.noviceLabel, t("ffa.novice"));
        setText(this.open, t("ffa.open"));
    }

    public update(gamemode: string): void {
        this.picked = gamemode;
        const block = this.loadouts.noviceBlock();
        // A player who switches to a loadout that Novice does not take would only be refused there
        if (block && gamemode === NOVICE) {
            this.pick(OPEN);
            return;
        }
        const limits = noviceLimits();
        this.novice.disabled = block !== null;
        const reasons = [...(block?.level ? [t("ffa.levelOver", limits)] : []), ...(block?.rarity ? [t("ffa.rarityOver", limits)] : [])];
        const title = reasons.join("\n");
        if (this.novice.title !== title) this.novice.title = title;
        setShown(this.limit, block !== null);
        setText(this.limit, `≤${block?.level ? limits.level : limits.rarity}`);
        for (const node of [this.novice, this.open]) {
            const on = node.dataset.ffaRoom === gamemode;
            toggleClass(node, "ab-blue", on);
            toggleClass(node, "ab-gray", !on);
            node.setAttribute("aria-pressed", String(on));
        }
    }
}

export class TeamRow implements ModeRow {
    private readonly text = el("span", "hm-team-txt ol-thin");
    public readonly root = el("div", "hm-row is-team", {}, [this.text]);

    public constructor(private readonly net: DiepNetClient) {}

    public applyLocale(): void {}

    public update(): void {
        const { match } = this.net.state;
        setText(this.text, match ? t("match.waiting", { online: match.onlineCount, max: match.maxPlayers }) : "");
    }
}

export class SandboxRow implements ModeRow {
    private readonly input = el("input", "hm-sbx-input", {
        type: "text",
        maxlength: SANDBOX_ROOM_CODE_LENGTH,
        autocomplete: "off",
        autocapitalize: "characters",
        spellcheck: "false",
        enterkeyhint: "go",
        "data-home-room-code": "",
    });
    private readonly copyLabel = el("span");
    private readonly copy = button("ab ab-blue hm-sub-btn", () => void this.copyInvite(), [this.copyLabel]);
    private readonly fresh = button("ab ab-gray hm-sub-btn", () => this.join(""));
    public readonly root = el("div", "hm-row is-sbx", { role: "group" }, [this.input, this.copy, this.fresh]);
    private copiedUntil = 0;

    public constructor(private readonly net: DiepNetClient, private readonly join: (code: string) => void) {
        this.copy.dataset.homeAction = "copy-invite";
        this.fresh.dataset.homeAction = "new-room";
        this.input.addEventListener("focus", () => this.input.select());
        // A code is entered as soon as it is complete
        this.input.addEventListener("input", (e) => {
            if (e instanceof InputEvent && e.isComposing) return;
            this.input.value = this.input.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
            if (this.input.value.length === SANDBOX_ROOM_CODE_LENGTH) this.enter();
        });
        this.input.addEventListener("keydown", (e) => {
            if (e.key !== "Enter" || e.isComposing || e.keyCode === 229 || e.repeat) return;
            e.preventDefault();
            this.enter();
        });
    }

    private enter(): void {
        const code = normalizeSandboxRoomCode(this.input.value);
        this.input.blur();
        if (code && code !== this.net.getSandboxRoomCode()) this.join(code);
    }

    private async copyInvite(): Promise<void> {
        const url = this.net.buildSandboxInviteUrl();
        if (!url) return;
        await copyTextWithFallback(url);
        this.copiedUntil = performance.now() + COPIED_MS;
    }

    public applyLocale(): void {
        this.root.setAttribute("aria-label", t("sandbox.roomCodeLabel"));
        setPlaceholder(this.input, t("sandbox.roomCodeLabel"));
        this.copy.title = t("sandbox.copyInvite");
        setText(this.fresh, t("sandbox.newRoom"));
    }

    public update(_gamemode: string, now: number): void {
        const room = this.net.getSandboxRoomCode();
        if (document.activeElement !== this.input) {
            const code = room || this.net.currentRoomCode;
            if (this.input.value !== code) this.input.value = code;
        }
        this.input.dataset.homeRoomCode = room;
        this.copy.disabled = !room;
        const copied = now < this.copiedUntil;
        setText(this.copyLabel, t(copied ? "squad.copiedCode" : "squad.copyCode"));
        toggleClass(this.copy, "ab-green", copied);
        toggleClass(this.copy, "ab-blue", !copied);
    }
}
