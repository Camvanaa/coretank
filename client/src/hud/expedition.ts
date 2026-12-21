import { fieldGear } from "./fieldGear";
import { CORE_BY_ID, TALENTS, RARITIES, WEAPON_BY_ID } from "../../../shared/src";
import { zoneMap } from "../../../shared/src/zoneMap";
import { type ZoneState } from "../../../shared/src/expedition";
import { errorText, updateAccount, readBestiary } from "../account";
import { bestiaryButton } from "../bestiary";
import { isInventoryOverlayOpen } from "../inventory";
import { progress } from "../hangar/progression";
import { localizeText, t, type MessageKey } from "../i18n";
import type { DiepNetClient } from "../net/client";
import { el } from "../ui/arena/dom";

export class ExpeditionHud {
    private readonly title = el("strong", "zone-title ol");
    private readonly panel = el("div", "zone-panel adark");
    public readonly root = el("div", "zone-hud", { hidden: true }, [this.title, this.panel]);
    private readonly notices = el("div", "zone-notices");
    private readonly bossBar = el("div", "zone-boss adark ol", {hidden:true});
    private boss?: typeof this.net.state.zoneBoss;
    private squad?: typeof this.net.state.squad;
    private readonly markers = el("div", "squad-markers");
    private previous?: ZoneState;
    private busy = false;

    constructor(private net: DiepNetClient, blocked: () => boolean, map: HTMLElement) {
        map.append(this.markers);
        this.root.append(this.notices, this.bossBar, bestiaryButton(readBestiary));
        window.addEventListener("keydown", e => {
            if (this.root.hidden || blocked() || e.repeat || e.ctrlKey || e.altKey || e.metaKey || document.querySelector("dialog[open]") || isInventoryOverlayOpen()) return;
            if (e.code === "KeyI" || e.code === "KeyL") void fieldGear(net, e.code === "KeyI").catch(err => this.panel.append(errorText(err)));
            if (/^[1-8]$/.test(e.key)) this.panel.querySelector<HTMLButtonElement>(`[data-field-stat="${+e.key - 1}"]`)?.click();
        });
    }

    private notice(text: string, channel: 0 | 2) {
        const messages = this.net.state.chatMessages;
        messages.push({name:t("zone.system"), channel, kind:0, anchor:0, teammate:false, receivedAtMs:performance.now(), text});
        if (messages.length > 50) messages.shift();
    }

    private updateSquad() {
        const squad = this.net.state.squad;
        if (squad === this.squad) return;
        this.squad = squad;
        this.markers.replaceChildren();
        if (!squad) return;
        for (const event of squad.events.splice(0)) {
            this.notice(t(`squad.${event.type}`, {name:event.name || t("hud.unnamed"),level:event.level ?? 0}), 2);
        }
        for (const mate of squad.markers) {
            const marker = el("div", "squad-marker ol", {}, [mate.name || t("hud.unnamed"),
                el("progress", "", {value:mate.health,max:1})]);
            marker.style.left = `${50 + mate.x / 400}%`;
            marker.style.top = `${50 + mate.y / 120}%`;
            if (mate.x > 0) marker.style.transform = "translateX(-100%)";
            this.markers.append(marker);
        }
    }

    public update(alive: boolean) {
        this.updateSquad();
        const state = this.net.state.zone;
        this.root.hidden = !alive || !state;
        const boss = this.net.state.zoneBoss;
        if (this.boss !== boss) {
            this.bossBar.hidden = !boss;
            if (boss) {
                const name = `${localizeText(RARITIES[boss.rarity].name)} ${t(`mob.${boss.kind}`)}`;
                this.bossBar.replaceChildren(`${name} · ${t("zone.phase", {phase:boss.phase})}`, el("progress", "", {value:String(boss.hp), max:String(boss.max)}));
                if (!this.boss) this.notice(t("zone.boss", {name}), 0);
            }
            this.boss = boss;
        }
        if (!state || !alive) return;
        for (const drop of this.net.state.pickups.splice(0)) {
            const rarity = RARITIES[drop.rarity];
            const notice = el("div", "zone-pickup ol", {}, [`+ ${localizeText(rarity.name)} ${localizeText(WEAPON_BY_ID[drop.kind].name)}`]);
            notice.style.color = rarity.color;
            this.notices.append(notice);
            setTimeout(() => notice.remove(), 4500);
        }
        const map = zoneMap(this.net.state.serverGamemode);
        const player = this.net.state.getPlayer();
        const depth = player && map.at(player.x,player.y)?.depth || 0;
        const title = `${t(`mode.${this.net.state.serverGamemode.split("/")[1]}` as MessageKey)} · ${depth < map.checkpoints[1].depth ? 1 : depth < map.checkpoints[2].depth ? 2 : 3}/3`;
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
