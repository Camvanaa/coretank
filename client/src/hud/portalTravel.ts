import type { ZoneId } from "../../../shared/src/layeredMap";
import { CROSSING, seamGap, seamsOf, type SeamSide, type SeamWeather } from "../../../shared/src/world";
import { zoneMap } from "../../../shared/src/zoneMap";
import type { DiepNetClient } from "../net/client";
import { isSpiralRoom } from "../protocol/state";
import { SEAM_WEATHER_STYLES } from "../render/seamWeather";
import { resolveZoneId } from "../render/zoneTheme";
import { safeZoneTheme } from "./dungeonMap";
import { requestZonesPack } from "../render/zonesPack";
import { el, setShown, setStyle, toggleClass } from "../ui/arena/dom";

const FADE_MS = 260;
/** For border crossings, only fall back to the solid veil if the new zone has not answered after 700 ms. */
export const BORDER_VEIL_DELAY_MS = 700;

/**
 * Coordinates border crossings, portals and checkpoint travel.
 * Border crossings keep the drifting world-plane weather + own tank alive and only fade in the fallback
 * veil after 700 ms without an answer; portals and checkpoint travel use the veil with a soft fade-in.
 */
export class PortalTravel {
    public readonly root = el("div", "pt-veil", { "aria-hidden": "true", hidden: true });
    private zone: ZoneId | null = null;
    private sides: SeamSide[] = [];
    private hideAt = 0;
    private borderSince = 0;
    private veilPending = false;

    public constructor(private readonly net: DiepNetClient, private readonly playerName: () => string) {}

    public get active(): boolean {
        return this.net.state.crossing.active;
    }

    /** True while actively crossing a seamless border (keep drawing drifting weather + own tank). */
    public get isBorderCrossing(): boolean {
        return this.active && this.net.state.crossing.side !== undefined;
    }

    public start(to: ZoneId | "", ticket: string, seam: string): void {
        if (!to) return this.net.rollback(ticket);
        requestZonesPack(true);
        const { zone, crossing } = this.net.state;
        if (this.active || !zone) return;
        this.nearest();
        crossing.side = this.sides.find(side => side.seam.id === seam && side.to === to);
        crossing.distance = crossing.side ? Math.min(CROSSING.leave, crossing.distance) : Infinity;
        this.hideAt = 0;
        const weatherColor = crossing.side ? SEAM_WEATHER_STYLES[crossing.side.seam.weather as SeamWeather].base : safeZoneTheme(to).ground;
        setStyle(this.root, "--pt", weatherColor);
        if (crossing.side) {
            this.borderSince = performance.now();
            this.veilPending = false;
            toggleClass(this.root, "is-on", false);
            setShown(this.root, false);
        } else {
            this.borderSince = 0;
            this.showVeilSoft();
        }
        this.net.transfer(to, ticket, this.playerName(), zone.loadout);
    }

    private showVeilSoft(): void {
        setShown(this.root, true);
        toggleClass(this.root, "is-on", false);
        // Trigger transition on the next frame so opacity fades softly from 0 -> 1.
        this.veilPending = true;
    }

    private nearest(): void {
        const { state } = this.net, { crossing } = state;
        const player = state.getPlayer(), zone = state.zone && player && !isSpiralRoom(state) ? resolveZoneId(state.serverGamemode) : null;
        if (this.zone !== zone) {
            this.zone = zone;
            this.sides = zone ? seamsOf(zone, zoneMap(zone).width) : [];
        }
        crossing.side = undefined;
        crossing.distance = Infinity;
        if (!player) return;
        for (const side of this.sides) {
            const distance = seamGap(side, player.x, player.y);
            if (distance >= 0 && distance < crossing.distance) {
                crossing.side = side;
                crossing.distance = distance;
            }
        }
    }

    public update(now: number): void {
        this.net.checkPassage(now);
        if (this.active) {
            if (this.borderSince > 0 && this.root.hidden && now - this.borderSince >= BORDER_VEIL_DELAY_MS) {
                this.showVeilSoft();
            }
            if (this.veilPending && !this.root.hidden) {
                this.veilPending = false;
                void this.root.offsetWidth;
                toggleClass(this.root, "is-on", true);
            }
            return;
        }
        this.borderSince = 0;
        this.veilPending = false;
        if (!this.root.hidden && !this.hideAt) {
            toggleClass(this.root, "is-on", false);
            this.hideAt = now + FADE_MS;
        } else if (this.hideAt && now >= this.hideAt) {
            this.hideAt = 0;
            setShown(this.root, false);
        }
        this.nearest();
        const { side, distance } = this.net.state.crossing;
        this.net.warmZone(side?.to, distance, now);
    }
}
