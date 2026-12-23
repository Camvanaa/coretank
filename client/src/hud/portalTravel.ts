import type { ZoneId } from "../../../shared/src/layeredMap";
import type { DiepNetClient } from "../net/client";
import { t, type MessageKey } from "../i18n";
import { ZONE_THEMES } from "../render/zoneTheme";
import { el, setShown, setStyle, setText, toggleClass } from "../ui/arena/dom";

/** Longer than this and the player had better see the home page. */
const LIMIT_MS = 12_000;
const FADE_MS = 260;

/** Takes the player through a portal: covers the picture, connects to the next zone, and spawns there with the same loadout. */
export class PortalTravel {
    public readonly root: HTMLElement;
    private readonly name = el("div", "pt-name ol");
    private to: ZoneId | null = null;
    private loadout = "";
    private since = 0;
    private stage: "opening" | "joining" | "spawning" = "opening";
    private hideAt = 0;

    public constructor(private readonly net: DiepNetClient, private readonly playerName: () => string) {
        this.root = el("div", "pt-veil", { role: "status", hidden: true }, [this.name]);
    }

    /** Between two zones; neither the home page nor the game should show. */
    public get active(): boolean {
        return this.to !== null && this.stage !== "opening";
    }

    public start(to: ZoneId, now: number): void {
        if (this.to !== null || !this.net.state.zone) return;
        this.to = to;
        this.stage = "opening";
        this.since = now;
        this.loadout = this.net.state.zone.loadout;
        const name = t(`mode.${to}` as MessageKey);
        setText(this.name, name);
        setStyle(this.root, "--pt", ZONE_THEMES[to].mapWall);
        setShown(this.root, true);
        // The next frame, so that it fades in
        requestAnimationFrame(() => toggleClass(this.root, "is-on", this.to !== null));
        this.net.transfer(`expedition/${to}`, () => { this.stage = "joining"; }, () => {
            this.finish(performance.now());
            this.net.state.pushNotification(t("portal.closed", { zone: name }), 0xff4444, 5000, "portal", performance.now());
        });
    }

    public update(now: number): void {
        if (this.to === null) {
            if (this.hideAt && now >= this.hideAt) {
                this.hideAt = 0;
                setShown(this.root, false);
            }
            return;
        }
        const { state, status } = this.net;
        if (this.stage === "joining" && state.accepted) {
            this.stage = "spawning";
            this.net.sendSpawn(this.playerName(), this.loadout);
        }
        if ((this.stage === "spawning" && state.isAlive()) || (this.stage !== "opening" && status === "disconnected") || now - this.since > LIMIT_MS) this.finish(now);
    }

    private finish(now: number): void {
        this.to = null;
        this.hideAt = now + FADE_MS;
        toggleClass(this.root, "is-on", false);
    }
}
