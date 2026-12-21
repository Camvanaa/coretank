import { fieldGear } from "./fieldGear";
import { CORE_BY_ID, TALENTS, RARITIES, WEAPON_BY_ID } from "../../../shared/src";
import { CHECKPOINTS, type ZoneState } from "../../../shared/src/expedition";
import { errorText, updateAccount } from "../account";
import { progress } from "../hangar/progression";
import { localizeText, t, type MessageKey } from "../i18n";
import type { DiepNetClient } from "../net/client";
import { el } from "../ui/arena/dom";

export class ExpeditionHud {
    private readonly title = el("strong", "zone-title ol");
    private readonly panel = el("div", "zone-panel adark");
    public readonly root = el("div", "zone-hud", { hidden: true }, [this.title, this.panel]);
    private readonly notices = el("div", "zone-notices");
    private previous?: ZoneState;
    private busy = false;

    constructor(private net: DiepNetClient, blocked: () => boolean) {
        this.root.append(this.notices);
        window.addEventListener("keydown", e => {
            if (this.root.hidden || blocked() || e.repeat || e.ctrlKey || e.altKey || e.metaKey || document.querySelector("dialog[open]")) return;
            if (e.code === "KeyI" || e.code === "KeyL") void fieldGear(net, e.code === "KeyI").catch(err => this.panel.append(errorText(err)));
            if (/^[1-8]$/.test(e.key)) this.panel.querySelector<HTMLButtonElement>(`[data-field-stat="${+e.key - 1}"]`)?.click();
        });
    }

    public update(alive: boolean) {
        const state = this.net.state.zone;
        this.root.hidden = !alive || !state;
        if (!state || !alive) return;
        for (const drop of this.net.state.pickups.splice(0)) {
            const rarity = RARITIES[drop.rarity];
            const notice = el("div", "zone-pickup ol", {}, [`+ ${localizeText(rarity.name)} ${localizeText(WEAPON_BY_ID[drop.kind].name)}`]);
            notice.style.color = rarity.color;
            this.notices.append(notice);
            setTimeout(() => notice.remove(), 4500);
        }
        const x = this.net.state.getPlayer()?.x ?? 0;
        const title = `${t("mode.fields")} · ${x < CHECKPOINTS[1] ? 1 : x < CHECKPOINTS[2] ? 2 : 3}/3`;
        if (title !== this.title.textContent) this.title.textContent = title;
        if (state === this.previous) return;
        this.previous = state;
        const { unit, choices } = state;
        const submit = async (action: string, data: object) => {
            if (this.busy) return;
            this.busy = true;
            try { await updateAccount(action, { unit: unit.id, ...data }); this.net.refreshGear(); }
            catch (e) { this.panel.append(errorText(e)); }
            finally { this.busy = false; }
        };
        const grid = el("div", "zone-stats");
        this.panel.replaceChildren(progress(unit), t("unit.unspent", { count: unit.unspent }), grid);
        unit.stats.forEach((n, i) => {
            const cap = CORE_BY_ID[unit.core].statCaps[i];
            const name = t(`stat.${i}` as MessageKey);
            const button = el("button", "ab ab-green", { "data-field-stat": String(i), title: t("unit.permanent", { name }) },
                [`${i + 1} ${name} ${n}/${cap}`]);
            button.style.backgroundImage = `linear-gradient(90deg,#007b55 ${100*n/cap}%, #0004 0)`;
            button.disabled = !unit.unspent || n >= cap;
            button.onclick = () => void submit("allocate", { stat: i, count: 1 });
            grid.append(button);
        });
        if (choices.length) {
            const popup = el("div", "zone-talents adark");
            for (const effect of choices) {
                const button = el("button", "ab ab-blue", {}, [t(`talent.${effect}`, TALENTS[effect])]);
                button.onclick = () => void submit("talent", { effect });
                popup.append(button);
            }
            this.panel.append(popup);
        }
    }
}
