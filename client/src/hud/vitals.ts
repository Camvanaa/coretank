import { t } from "../i18n";
import type { DiepNetClient } from "../net/client";
import { ColorId } from "../protocol/constants";
import type { TankPreviewSource, TankSpriteCache } from "../render/geometry";
import { el, noFocus, setShown, setStyle, setText, toggleClass } from "../ui/arena/dom";
import { TankCanvas } from "../ui/arena/tankCanvas";
import { BarFill } from "../ui/components/bar";
import { getUiRenderContext } from "../ui/components/renderContext";

/** How long the first click on × waits for the second one. */
const LEAVE_CONFIRM_MS = 3000;

/** Round tank portrait over the left end of a health bar with the name in it. */
class HealthCard {
    private readonly tank: TankCanvas;
    private readonly pointer = el("span", "vt-pointer", { hidden: true });
    private readonly fill = new BarFill(1);
    private readonly name = el("span", "vt-name ol-thin", { dir: "auto" });
    public readonly root: HTMLElement;

    public constructor(sprites: TankSpriteCache, className: string) {
        this.tank = new TankCanvas(sprites);
        this.root = el("div", `vt-card ${className}`, {}, [
            el("div", "vt-bar", {}, [this.fill.root, this.name]),
            el("div", "vt-portrait", {}, [this.tank.el, this.pointer]),
        ]);
    }

    /** `size` is the portrait's in CSS pixels; `heading` is the direction to a mate in radians. */
    public update(name: string, health: number, tank: TankPreviewSource | null, size: number, dpr: number, color: number = ColorId.Tank, heading?: number): void {
        setText(this.name, name || t("hud.unnamed"));
        this.fill.set(health, health > 0.5 ? "#00e16e" : health > 0.25 ? "#ffc83d" : "#f14e54");
        this.tank.draw(tank, getUiRenderContext().palette, size, dpr, size * 0.011, -Math.PI / 6, 0.5, true, size, color);
        setShown(this.pointer, heading !== undefined);
        if (heading !== undefined) setStyle(this.pointer, "transform", `rotate(${Math.round((heading * 180) / Math.PI)}deg)`);
    }
}

/** Top left in every mode: ×, the own health bar and, in a squad, one smaller bar per mate in the zone. */
export class Vitals {
    private readonly leaveBtn = el("button", "ab ab-red vt-leave", { type: "button" });
    private readonly own: HealthCard;
    private readonly mates: HealthCard[] = [];
    private readonly list = el("div", "vt-mates");
    private leaveUntil = 0;

    /** Buttons beside the console button; ArenaHud puts the performance line after them. */
    public readonly row = el("div", "ah-top-row", {}, [this.leaveBtn]);
    public readonly root: HTMLElement;
    /** Pieces that an open panel may cover one by one. */
    public readonly parts: readonly HTMLElement[];

    public constructor(
        private readonly net: DiepNetClient,
        private readonly sprites: TankSpriteCache,
        leave: () => void
    ) {
        this.own = new HealthCard(sprites, "is-own");
        this.root = el("div", "ah-vitals", { hidden: true }, [this.own.root, this.list]);
        this.parts = [this.row, this.own.root, this.list];
        noFocus(this.leaveBtn);
        this.leaveBtn.addEventListener("click", () => {
            if (!this.leaveUntil) return this.askToLeave(performance.now() + LEAVE_CONFIRM_MS);
            this.askToLeave(0);
            leave();
        });
        this.askToLeave(0);
    }

    /** Where the own bar ends, from the top of the HUD. */
    public get ownBottom(): number {
        return this.root.offsetTop + this.own.root.offsetHeight;
    }

    public applyLocale(): void {
        this.askToLeave(this.leaveUntil);
    }

    /** Until the given time × asks "Leave?", and the next click goes through. */
    private askToLeave(until: number): void {
        this.leaveUntil = until;
        toggleClass(this.leaveBtn, "is-asking", until > 0);
        setText(this.leaveBtn, until ? t("hud.leaveConfirm") : "×");
        this.leaveBtn.title = t("hud.leave");
        this.leaveBtn.setAttribute("aria-label", t(until ? "hud.leaveConfirm" : "hud.leave"));
    }

    /** `unitPx` is one em of the HUD. */
    public update(alive: boolean, now: number, dpr: number, unitPx: number): void {
        setShown(this.leaveBtn, alive);
        setShown(this.root, alive);
        if (this.leaveUntil && (!alive || now >= this.leaveUntil)) this.askToLeave(0);
        const { state } = this.net;
        const player = state.getPlayer();
        if (!alive || !player) return;

        const size = Math.round(3 * unitPx);
        const share = player.maxHealth > 0 ? player.health / player.maxHealth : 0;
        this.own.update(player.name, share, this.net.getTankPreview(state.camera!.tank), size, dpr, player.color);

        const mates = state.zone ? state.squad?.markers ?? [] : [];
        while (this.mates.length < mates.length) {
            const card = new HealthCard(this.sprites, "is-mate");
            this.mates.push(card);
            this.list.append(card.root);
        }
        for (const [i, card] of this.mates.entries()) {
            const mate = mates[i];
            setShown(card.root, Boolean(mate));
            if (!mate) continue;
            const heading = Math.atan2(mate.y - player.worldY, mate.x - player.worldX);
            card.update(mate.name, mate.health, this.net.getTankPreview(mate.build), Math.round(2.2 * unitPx), dpr, ColorId.Tank, heading);
        }
    }
}
