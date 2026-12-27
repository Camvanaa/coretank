import type { Loadout } from "../../../../shared/src";
import { parentZone } from "../../../../shared/src/catalog/expedition";
import type { ZoneId } from "../../../../shared/src/layeredMap";
import { SQUAD, type SquadMate, type SquadZone } from "../../../../shared/src/squad";
import { account } from "../../account";
import { loadoutToPreviewBuild } from "../../hangar/store";
import { isSoloZone } from "../../hud/colosseum";
import { safeZoneTheme } from "../../hud/dungeonMap";
import { copyTextWithFallback } from "../../hud/sandboxToolbar";
import { getLocale, t } from "../../i18n";
import { ColorId } from "../../protocol/constants";
import { el, setShown, setStyle, setText, toggleClass } from "../arena/dom";
import { SILHOUETTES } from "../arena/icons";
import { TankCanvas } from "../arena/tankCanvas";
import { getUiRenderContext } from "../components/renderContext";
import { button, icon, setName, setPlaceholder } from "./parts";
import { listNames, mateName, zoneName, type HomeSquad } from "./squad";

type Gear = Pick<Loadout, "core" | "weapons">;

/** Members who have not chosen a loadout, or whose loadout cannot be deployed, show a plain grey tank. */
const NEUTRAL: Gear = { core: "tick", weapons: [{ kind: "cannon", rarity: 0, mount: 0, aim: 0 }] };
const COPIED_MS = 1800;

export interface SquadPanelHost {
    /** The name in the field, for the own place while there is no squad. */
    readonly playerName: string;
    /** The selected loadout, unless it cannot be deployed. */
    readonly gear: Gear | null;
    readonly zone: SquadZone;
    /** Formatted start-point label (`原野 · 出生点`) for `zone`. */
    startLabel(zone: ZoneId): string;
    /** Opens the shared world map picker (leader can change region; member picks inside squad's region). */
    openStartPicker(): void;
    /** × was pressed. */
    onClose(): void;
    onStartNow(): void;
}

interface Occupant {
    readonly mate?: SquadMate;
    readonly name: string;
    readonly gear: Gear | null;
    readonly self: boolean;
    readonly leads: boolean;
}

/** One of the four places: tank, name, crown for the leader, and whether he is ready. */
class Slot {
    public readonly root = el("div", "hm-sq-slot");
    private readonly body = el("div", "hm-sq-slot-body");
    private readonly check = icon(SILHOUETTES.check, "hm-sq-state-ico");
    private readonly pin = icon(SILHOUETTES.pin, "hm-sq-state-ico");
    private readonly stateText = el("span", "ol-thin");
    private readonly state = el("div", "hm-sq-state", {}, [this.check, this.pin, this.stateText]);
    private readonly tank = new TankCanvas(getUiRenderContext().sprites);
    private key = "";

    public constructor(private readonly squad: HomeSquad) {
        this.root.append(this.body, this.state);
    }

    public update(who: Occupant | undefined, unit: number, dpr: number, now: number): void {
        const { squad } = this;
        const mate = who?.mate;
        const canKick = mate !== undefined && squad.leading && !who!.self;
        const size = Math.max(40, Math.round(3.1 * unit));
        const key = who ? JSON.stringify([mate?.id, who.name, who.gear, who.leads, canKick, getLocale(), size, dpr]) : getLocale();
        if (key !== this.key) {
            this.key = key;
            if (who) this.draw(who, canKick, size, dpr);
            else this.body.replaceChildren(el("span", "hm-sq-empty ol-thin", {}, [t("squad.emptySlot")]));
        }

        const offline = mate ? squad.offlineLeft(mate, now) : 0;
        const state = !who ? "" : offline ? "off" : mate?.inZone ? "zone" : mate?.ready ? "ready" : "not";
        toggleClass(this.root, "is-empty", !who);
        toggleClass(this.root, "is-self", who?.self ?? false);
        for (const name of ["off", "zone", "ready"]) toggleClass(this.root, `is-${name}`, state === name);
        setShown(this.state, who !== undefined);
        setShown(this.check, state === "ready");
        setShown(this.pin, state === "zone");
        if (mate?.inZone) {
            const theme = safeZoneTheme(mate.inZone);
            setStyle(this.root, "--zc", theme.accent);
            setStyle(this.root, "--zd", theme.accentDark);
        }
        if (state === "off") setText(this.stateText, t("squad.stateOffline", { sec: Math.ceil(offline / 1000) }));
        else if (mate?.inZone) setText(this.stateText, t("squad.stateZone", { zone: zoneName(mate.inZone) }));
        else setText(this.stateText, t(state === "ready" ? "squad.stateReady" : "squad.stateNot"));
    }

    private draw({ mate, name, gear, leads }: Occupant, canKick: boolean, size: number, dpr: number): void {
        const { palette } = getUiRenderContext();
        this.tank.draw(loadoutToPreviewBuild(gear ?? NEUTRAL), palette, size, dpr, 0.25 * (size / 56), -Math.PI / 6, 0.5, true, size, gear ? ColorId.Tank : ColorId.Barrel);
        this.body.replaceChildren(
            el("div", "hm-sq-tank", {}, [this.tank.el]),
            el("div", "hm-sq-name-row", {}, [
                ...(leads ? [icon(SILHOUETTES.crown, "hm-sq-crown")] : []),
                el("span", "hm-sq-who ol-thin", { title: name, dir: "auto" }, [name]),
            ])
        );
        if (!canKick) return;
        const kick = button("ab ab-red hm-sq-kick", () => this.squad.kick(mate!), [icon(SILHOUETTES.close, "hm-sq-kick-ico")]);
        setName(kick, `${t("squad.kick")} ${name}`);
        this.body.append(kick);
    }
}

/** One box: closed it is the squad button at the end of the zone row, open it is the panel. The stylesheet moves it. */
export class SquadPanel {
    private readonly toggleLabel = el("span", "ol-thin");
    private readonly toggle = button("hm-sq-toggle squad-open", () => {
        if (isSoloZone(this.host.zone)) {
            this.squad.notice(t("squad.soloZone"));
            return;
        }
        this.squad.opened = true;
    }, [icon(SILHOUETTES.squad, "hm-sq-toggle-ico"), this.toggleLabel]);

    private readonly title = el("span", "hm-sq-title ol-thin");
    /** Start-point chip: opens the shared world map (leader may change region, members pick within squad's region). */
    private readonly zoneLabel = el("span", "hm-sq-zone-txt ol-thin");
    private readonly zoneBtn = button("hm-sq-zone", () => this.host.openStartPicker(), [
        icon(SILHOUETTES.pin, "hm-sq-zone-pin"),
        this.zoneLabel,
        icon(SILHOUETTES.chevRight, "hm-sq-zone-more"),
    ]);
    private readonly zoneGroup = el("div", "hm-sq-zones", { role: "group" }, [this.zoneBtn]);
    private readonly publicLabel = el("span", "ol-thin");
    private readonly publicBox = button("hm-sq-pub", () => this.squad.setOpen(!this.isPublic), [
        el("span", "hm-sq-chk", {}, [icon(SILHOUETTES.check, "hm-sq-chk-ico")]),
        this.publicLabel,
    ]);
    private readonly find = button("ab ab-blue hm-sq-btn squad-find", () => void this.squad.find());
    private readonly create = button("ab ab-green hm-sq-btn squad-create", () => this.squad.create(parentZone(this.host.zone) ?? this.host.zone));
    private readonly close = button("ab ab-red hm-sq-x squad-close", () => this.host.onClose(), [icon(SILHOUETTES.close, "hm-sq-x-ico")]);

    private readonly slots = Array.from({ length: SQUAD.size }, () => new Slot(this.squad));

    private readonly code = el("span", "hm-sq-code squad-code ol-thin");
    private readonly copyLabel = el("span");
    private readonly copy = button("ab ab-blue hm-sq-btn", () => void this.copyCode(), [icon(SILHOUETTES.copy, "hm-sq-copy-ico"), this.copyLabel]);
    private readonly codeGroup = el("div", "hm-sq-code-grp", {}, [this.code, this.copy]);
    private readonly status = el("span", "hm-sq-status ol-thin", { role: "status" });
    private readonly startNow = button("ab ab-blue hm-sq-btn squad-start", () => this.host.onStartNow());
    private readonly statusGroup = el("div", "hm-sq-status-grp", {}, [this.status, this.startNow]);
    private readonly error = el("span", "hm-sq-status is-bad ol-thin", { role: "alert" });
    private readonly codeInput = el("input", "hm-sq-input squad-input", {
        type: "text",
        maxlength: 6,
        autocomplete: "off",
        autocapitalize: "characters",
        spellcheck: "false",
        enterkeyhint: "go",
    });
    private readonly joinButton = button("ab ab-blue hm-sq-btn squad-join", () => this.join());
    private readonly joinGroup = el("div", "hm-sq-join-grp", {}, [this.error, this.codeInput, this.joinButton]);

    private readonly inner = el("div", "hm-sq-inner", {}, [
        el("header", "hm-sq-head", {}, [
            this.title,
            this.zoneGroup,
            this.publicBox,
            el("div", "hm-sq-head-r", {}, [this.find, this.create, this.close]),
        ]),
        el("div", "hm-sq-grid", {}, this.slots.map((slot) => slot.root)),
        el("footer", "hm-sq-foot", {}, [this.codeGroup, this.statusGroup, this.joinGroup]),
    ]);
    public readonly root = el("section", "hm-sq-panel", {}, [this.inner, this.toggle]);

    private shown: boolean | null = null;
    private copiedUntil = 0;

    public constructor(private readonly squad: HomeSquad, private readonly host: SquadPanelHost) {
        this.publicBox.setAttribute("role", "checkbox");
        this.codeInput.addEventListener("input", () => {
            this.codeInput.value = this.codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
            this.squad.clearError();
        });
        this.codeInput.addEventListener("keydown", (e) => {
            if (e.key !== "Enter" || e.isComposing || e.repeat) return;
            e.preventDefault();
            this.join();
        });
        this.applyLocale();
    }

    private get isPublic(): boolean {
        return this.squad.view?.open ?? this.squad.open;
    }

    public applyLocale(): void {
        for (const node of [this.toggleLabel, this.title]) setText(node, t("squad.title"));
        this.root.setAttribute("aria-label", t("squad.title"));
        this.toggle.setAttribute("aria-label", t("squad.title"));
        setName(this.close, t("mode.exitZonePicker"));
        setText(this.publicLabel, t("squad.public"));
        setText(this.create, t("squad.create"));
        setText(this.startNow, t("squad.startNow"));
        setText(this.joinButton, t("squad.join"));
        setPlaceholder(this.codeInput, t("squad.codePlaceholder"));
    }

    /** `open` grows the button into the panel. Nothing inside is laid out anew for it. */
    public setOpen(open: boolean): void {
        if (open === this.shown) return;
        const focused = this.root.contains(document.activeElement);
        this.shown = open;
        this.inner.inert = !open;
        this.toggle.inert = open;
        if (focused) (open ? this.close : this.toggle).focus({ preventScroll: true });
    }

    public update(now: number, unit: number, dpr: number): void {
        const { squad, host } = this;
        const { view, leading } = squad;
        const disabled = isSoloZone(host.zone);
        toggleClass(this.root, "is-disabled", disabled);
        if (disabled) {
            this.toggle.setAttribute("aria-disabled", "true");
            this.toggle.title = t("squad.soloZone");
        } else {
            this.toggle.removeAttribute("aria-disabled");
            this.toggle.title = "";
        }

        setShown(this.zoneGroup, view !== null);
        if (view) {
            const theme = safeZoneTheme(view.zone);
            this.zoneBtn.dataset.squadZone = view.zone;
            setStyle(this.zoneBtn, "--zc", theme.accent);
            setStyle(this.zoneBtn, "--zd", theme.accentDark);
            setText(this.zoneLabel, host.startLabel(view.zone));
            this.zoneBtn.title = t(leading ? "squad.changeZone" : "map.chooseStart");
        }
        this.publicBox.disabled = view !== null && !leading;
        this.publicBox.setAttribute("aria-checked", String(this.isPublic));
        setText(this.find, t(squad.finding ? "squad.finding" : "squad.find"));
        this.find.disabled = this.create.disabled = this.joinButton.disabled = squad.finding;
        for (const node of [this.find, this.create, this.joinGroup]) setShown(node, view === null);
        for (const node of [this.codeGroup, this.statusGroup]) setShown(node, view !== null);

        const self: Occupant = { name: host.playerName || t("hud.unnamed"), gear: host.gear, self: true, leads: false };
        this.slots.forEach((slot, i) => {
            const mate = view?.members[i];
            const own = mate?.id === account?.id;
            // The own loadout shows at once, before the server has heard of the change
            slot.update(mate ? { mate, name: mateName(mate), gear: own ? host.gear : mate.loadout ?? null, self: own, leads: i === 0 } : !view && i === 0 ? self : undefined, unit, dpr, now);
        });

        const error = squad.errorAt(now);
        if (!view) {
            setText(this.error, error);
            return;
        }
        this.codeInput.value = "";
        setText(this.code, view.code);
        const copied = now < this.copiedUntil;
        setText(this.copyLabel, t(copied ? "squad.copiedCode" : "squad.copyCode"));
        toggleClass(this.copy, "ab-green", copied);
        toggleClass(this.copy, "ab-blue", !copied);
        const text = error || this.statusText(now);
        setText(this.status, text);
        this.status.title = text;
        toggleClass(this.status, "is-bad", error !== "");
        toggleClass(this.status, "is-go", !error && squad.startsAt > 0);
        setShown(this.startNow, squad.canStartNow);
    }

    private statusText(now: number): string {
        const { squad } = this;
        const zone = zoneName(squad.view!.zone);
        if (squad.startsAt) return t("squad.countdown", { sec: Math.max(1, Math.ceil((squad.startsAt - now) / 1000)), zone });
        if (squad.matesInZone.length) return t("squad.late", { zone });
        if (!squad.others.length) return t("squad.alone");
        const waiting = squad.online.filter((m) => !m.ready && m.id !== account?.id);
        const count = { count: squad.online.filter((m) => m.ready).length, max: squad.online.length };
        return squad.me?.ready && waiting.length ? t("squad.waitingFor", { ...count, names: listNames(waiting) }) : t("squad.readyCount", count);
    }

    private join(): void {
        const code = this.codeInput.value;
        if (code.length === this.codeInput.maxLength) this.squad.join(code);
        else this.squad.fail(t("squad.codeLength"));
    }

    private async copyCode(): Promise<void> {
        if (!this.squad.view) return;
        await copyTextWithFallback(this.squad.view.code);
        this.copiedUntil = performance.now() + COPIED_MS;
    }
}
