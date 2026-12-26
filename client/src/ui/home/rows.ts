import { EXPEDITION } from "../../../../shared/src/catalog/expedition";
import type { ZoneId } from "../../../../shared/src/layeredMap";
import type { SquadZone } from "../../../../shared/src/squad";
import { isSoloZone } from "../../hud/colosseum";
import { t } from "../../i18n";
import { ZONE_THEMES } from "../../render/zoneTheme";
import { el, setStyle, setText, toggleClass } from "../arena/dom";
import { SILHOUETTES } from "../arena/icons";
import { button, icon } from "./parts";
import { zoneName } from "./squad";

export class ZoneRow {
    private readonly startLabel = el("span", "hm-start-text ol-thin");
    private readonly startBtn = button("hm-zone-btn hm-start-btn", () => this.openPicker(), [
        icon(SILHOUETTES.pin, "hm-start-ico"),
        this.startLabel,
        icon(SILHOUETTES.chevRight, "hm-start-more"),
    ]);
    private readonly soloLabel = el("span", "ol-thin");
    private readonly soloBtn = button("hm-zone-btn hm-solo-btn", () => this.select("expedition/colosseum"), [this.soloLabel]);
    public readonly root = el("div", "hm-row is-zones", { role: "group" }, [this.startBtn, this.soloBtn]);
    /** The zone chosen last (co-op or Colosseum). */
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
