import { EFFECT_BIT_BY_ID, RARITIES, type Rarity } from "../../../shared/src";
import { BIOMES } from "../../../shared/src/layeredMap";
import { usualRarity, zoneMap } from "../../../shared/src/zoneMap";
import { localizeText, t, type MessageKey } from "../i18n";
import type { WorldState } from "../protocol/state";
import { PORTAL_COLOR } from "../render/portals";
import { drawMapBeaconMark } from "../render/beacon";
import { BIOME_MAP_COLORS, DIFFICULTY_WATER_COLOR, mapWaters } from "../render/layeredGround";
import { drawSuperMarker, getZoneMapCanvas, getZonePlaceLabels, resolveZoneId, type ZoneId, type ZoneMapView } from "../render/zoneTheme";
import { el, noFocus, setShown, setText, toggleClass } from "../ui/arena/dom";
import { SILHOUETTES } from "../ui/arena/icons";
import { icon } from "../ui/home/parts";
import { isSoloZone } from "./colosseum";
import {
    CHECKPOINT_COLOR_LOCKED,
    CHECKPOINT_COLOR_OPEN,
    WaypointLayer,
    checkpointVisualState,
    mapTransform,
    travelHintText,
} from "./waypoints";

const zoneRaritiesCache = new Map<ZoneId, readonly Rarity[]>();

function raritiesInZone(zoneId: ZoneId): readonly Rarity[] {
    const cached = zoneRaritiesCache.get(zoneId);
    if (cached) return cached;
    const map = zoneMap(zoneId);
    const seen = new Set<number>();
    for (const cell of map.cells) seen.add(usualRarity(cell));
    const list = [...seen].sort((a, b) => a - b) as Rarity[];
    zoneRaritiesCache.set(zoneId, list);
    return list;
}

/**
 * Expedition large map overlay (#100).
 * Blits the cached static biome/difficulty canvas once per zone+view+size and draws live markers & place names on top.
 * Flat florr-style panel; on desktop only the panel intercepts pointer events so steering & firing keep working.
 */
export class ZoneMapOverlay {
    public readonly root: HTMLElement;
    public readonly panel: HTMLElement;
    private readonly titleEl: HTMLElement;
    private readonly hintEl: HTMLElement;
    private readonly diffBtn: HTMLButtonElement;
    private readonly closeBtn: HTMLButtonElement;
    private readonly stage: HTMLElement;
    private readonly frame: HTMLElement;
    private readonly canvas: HTMLCanvasElement;
    private readonly ctx: CanvasRenderingContext2D;
    private readonly waypoints: WaypointLayer;
    private readonly legend: HTMLElement;

    private open = false;
    private view: Exclude<ZoneMapView, "minimap"> = "biome";
    private activeZone: ZoneId | null = null;
    private legendKey = "";

    public constructor(
        private readonly onClose: () => void,
        private readonly onTravel?: (checkpoint: number) => void
    ) {
        this.titleEl = el("h2", "zm-title ol");
        this.hintEl = el("div", "zm-hint ol-thin", { hidden: true });
        this.diffBtn = el("button", "zm-btn zm-diff ol-thin", { type: "button", "aria-pressed": "false" }, [t("map.difficulty")]);
        noFocus(this.diffBtn);
        this.diffBtn.addEventListener("click", () => this.toggleView());

        this.closeBtn = el(
            "button",
            "zm-btn zm-close",
            { type: "button", "aria-label": t("map.close"), title: t("map.close") },
            [icon(SILHOUETTES.close, "zm-close-icon")]
        );
        noFocus(this.closeBtn);
        this.closeBtn.addEventListener("click", () => this.onClose());

        const headTop = el("div", "zm-head-top", {}, [
            this.titleEl,
            el("div", "zm-actions", {}, [this.diffBtn, this.closeBtn]),
        ]);
        const head = el("header", "zm-head", {}, [headTop, this.hintEl]);

        this.canvas = el("canvas", "zm-canvas", { "aria-hidden": "true" });
        this.ctx = this.canvas.getContext("2d")!;
        this.waypoints = new WaypointLayer("travel", (index) => this.onTravel?.(index));
        this.frame = el("div", "zm-frame", {}, [this.canvas, this.waypoints.root]);
        this.stage = el("div", "zm-stage", {}, [this.frame]);
        this.legend = el("div", "zm-legend");

        this.panel = el(
            "section",
            "zm-panel",
            { role: "dialog", "aria-label": t("map.title") },
            [head, this.stage, this.legend]
        );
        this.root = el("div", "zm-wrap", { hidden: true }, [this.panel]);
    }

    public get isOpen(): boolean {
        return this.open;
    }

    public setOpen(open: boolean): void {
        if (this.open === open) return;
        this.open = open;
        setShown(this.root, open);
        if (!open) this.activeZone = null;
    }

    public toggleView(): void {
        this.view = this.view === "biome" ? "difficulty" : "biome";
        this.diffBtn.setAttribute("aria-pressed", String(this.view === "difficulty"));
        toggleClass(this.diffBtn, "is-active", this.view === "difficulty");
        this.legendKey = "";
    }

    public applyLocale(): void {
        setText(this.diffBtn, t("map.difficulty"));
        this.closeBtn.setAttribute("aria-label", t("map.close"));
        this.closeBtn.title = t("map.close");
        this.panel.setAttribute("aria-label", t("map.title"));
        if (this.activeZone) {
            setText(this.titleEl, t(`mode.${this.activeZone}` as MessageKey));
        }
        this.waypoints.invalidate();
        this.legendKey = "";
    }

    private rebuildLegend(zoneId: ZoneId): void {
        const key = `${zoneId}:${this.view}:${t("map.boss")}`;
        if (this.legendKey === key) return;
        this.legendKey = key;

        const map = zoneMap(zoneId);
        const solo = isSoloZone(zoneId);
        const waters = mapWaters(zoneId);
        const hasStage = map.domes.some((d) => d.kind === "stage");
        const items: HTMLElement[] = [];
        const addChip = (color: string, label: string, kind: "box" | "dot" | "boss" | "ring" = "box") => {
            const swatch = el("i", `zm-swatch is-${kind}`);
            swatch.style.setProperty("--sw", color);
            items.push(el("span", "zm-item ol-thin", {}, [swatch, el("span", "", {}, [label])]));
        };

        if (this.view === "difficulty") {
            for (const r of raritiesInZone(zoneId)) {
                addChip(RARITIES[r].color, localizeText(RARITIES[r].name));
            }
            if (waters.length > 0) addChip(DIFFICULTY_WATER_COLOR, t("map.water"));
        } else {
            for (const b of map.layers.biomes) {
                if (solo && b === "gate") continue;
                addChip(BIOME_MAP_COLORS[b], localizeText(BIOMES[b]));
            }
            for (const { name, map: color } of waters) addChip(color, localizeText(name));
        }
        if (solo) {
            addChip(CHECKPOINT_COLOR_OPEN, t("map.gate"), "dot");
        } else {
            addChip(CHECKPOINT_COLOR_OPEN, t("map.checkpointOpen"), "dot");
            addChip(CHECKPOINT_COLOR_LOCKED, t("map.checkpointLocked"), "dot");
        }
        if (hasStage) addChip("#ffffff", t("map.stage"), "ring");
        if (map.portals.length > 0) addChip(PORTAL_COLOR, t("map.portal"), "dot");
        addChip("#f14e54", t("map.boss"), "boss");

        this.legend.replaceChildren(...items);
    }

    public render(state: WorldState, dpr: number): void {
        if (!this.open) return;
        const zoneId = resolveZoneId(state.serverGamemode);
        if (!zoneId) return;

        const map = zoneMap(zoneId);
        if (this.activeZone !== zoneId) {
            this.activeZone = zoneId;
            setText(this.titleEl, t(`mode.${zoneId}` as MessageKey));
        }
        this.rebuildLegend(zoneId);

        // Fit canvas cleanly inside stage (leaving room for the 3px frame border) at exact map aspect ratio
        const stageW = Math.floor(this.stage.clientWidth) - 6;
        const stageH = Math.floor(this.stage.clientHeight) - 6;
        if (stageW <= 0 || stageH <= 0) return;

        const aspect = map.width / map.height;
        let cssW = stageW;
        let cssH = Math.round(cssW / aspect);
        if (cssH > stageH) {
            cssH = stageH;
            cssW = Math.round(cssH * aspect);
        }
        cssW = Math.max(120, cssW);
        cssH = Math.max(60, cssH);

        const bw = Math.max(1, Math.round(cssW * dpr));
        const bh = Math.max(1, Math.round(cssH * dpr));
        if (this.canvas.width !== bw || this.canvas.height !== bh) {
            this.canvas.width = bw;
            this.canvas.height = bh;
        }
        const cssWStr = `${cssW}px`;
        const cssHStr = `${cssH}px`;
        if (this.canvas.style.width !== cssWStr) this.canvas.style.width = cssWStr;
        if (this.canvas.style.height !== cssHStr) this.canvas.style.height = cssHStr;

        const ctx = this.ctx;
        const atlas = getZoneMapCanvas(zoneId, bw, bh, { view: this.view });
        ctx.clearRect(0, 0, bw, bh);
        ctx.drawImage(atlas, 0, 0);

        const { fit, toX, toY } = mapTransform(map, bw, bh);
        const minSide = Math.min(bw, bh);

        // 1. Checkpoints / Gates (interactive buttons in cooperative zones; static green gates in solo zones) and Stage ring
        const solo = isSoloZone(zoneId);
        const interactive = !solo && Boolean(state.zone?.open);
        setShown(this.hintEl, interactive);
        if (interactive) {
            const busy = Boolean(state.zone?.busy);
            setText(this.hintEl, travelHintText(busy));
            toggleClass(this.hintEl, "is-busy", busy);
        }
        this.waypoints.sync(zoneId, cssW, cssH, state.zone, solo);

        const cpR = Math.max(4.5 * dpr, minSide * 0.0115);
        if (!interactive) {
            for (let i = 0; i < map.checkpoints.length; i++) {
                const cp = map.checkpoints[i];
                const cx = toX(cp.x);
                const cy = toY(cp.y);
                if (solo) {
                    ctx.beginPath();
                    ctx.arc(cx, cy, cpR + 2 * dpr, 0, Math.PI * 2);
                    ctx.fillStyle = "#181d24";
                    ctx.fill();
                    ctx.beginPath();
                    ctx.arc(cx, cy, cpR + 1.1 * dpr, 0, Math.PI * 2);
                    ctx.fillStyle = "#ffffff";
                    ctx.fill();
                    ctx.beginPath();
                    ctx.arc(cx, cy, cpR, 0, Math.PI * 2);
                    ctx.fillStyle = CHECKPOINT_COLOR_OPEN;
                    ctx.fill();
                } else {
                    const st = checkpointVisualState(i, state.zone, false);
                    if (st === "current") {
                        ctx.beginPath();
                        ctx.arc(cx, cy, cpR + 3.6 * dpr, 0, Math.PI * 2);
                        ctx.fillStyle = "#181d24";
                        ctx.fill();
                        ctx.beginPath();
                        ctx.arc(cx, cy, cpR + 2.4 * dpr, 0, Math.PI * 2);
                        ctx.fillStyle = "#ffffff";
                        ctx.fill();
                    }
                    ctx.beginPath();
                    ctx.arc(cx, cy, cpR + 1.4 * dpr, 0, Math.PI * 2);
                    ctx.fillStyle = "#181d24";
                    ctx.fill();
                    ctx.beginPath();
                    ctx.arc(cx, cy, cpR, 0, Math.PI * 2);
                    ctx.fillStyle = st === "locked" ? CHECKPOINT_COLOR_LOCKED : CHECKPOINT_COLOR_OPEN;
                    ctx.fill();
                }
            }
        }

        for (const dome of map.domes) {
            if (dome.kind !== "stage") continue;
            ctx.save();
            ctx.beginPath();
            ctx.arc(toX(dome.x), toY(dome.y), dome.radius * fit, 0, Math.PI * 2);
            ctx.strokeStyle = "#ffffff";
            ctx.lineWidth = 2 * dpr;
            ctx.stroke();
            ctx.restore();
        }

        for (const { x, y } of map.portals) {
            for (const [r, color] of [[cpR + 3.4 * dpr, "#181d24"], [cpR + 2.4 * dpr, "#ffffff"], [cpR + 1.2 * dpr, PORTAL_COLOR]] as const) {
                ctx.beginPath();
                ctx.arc(toX(x), toY(y), r, 0, Math.PI * 2);
                ctx.fillStyle = color;
                ctx.fill();
            }
        }

        // 2. Named places
        const labelFontPx = Math.max(11, Math.min(15, Math.min(cssW, cssH) * 0.025)) * dpr;
        ctx.save();
        ctx.font = `700 ${labelFontPx}px Ubuntu, "Noto Sans CJK SC", "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.lineJoin = "round";
        ctx.lineWidth = Math.max(3 * dpr, labelFontPx * 0.28);
        ctx.strokeStyle = "#14181e";
        ctx.fillStyle = "#ffffff";

        const labels: { x: number; y: number; half: number }[] = [];
        const drawLabel = (text: string, wx: number, wy: number) => {
            const halfW = ctx.measureText(text).width * 0.5 + 8 * dpr;
            const halfH = labelFontPx * 0.65 + 4 * dpr;
            const lx = Math.max(halfW, Math.min(bw - halfW, toX(wx)));
            const center = Math.max(halfH, Math.min(bh - halfH, toY(wy)));
            // On narrow maps neighbouring names can be wider than the ground between them.
            const half = halfW - 6 * dpr, line = labelFontPx + ctx.lineWidth + 2 * dpr;
            const ly = [center, center - line, center + line, center - 2 * line, center + 2 * line].find(y =>
                y >= halfH && y <= bh - halfH && labels.every(other =>
                    Math.abs(other.x - lx) >= other.half + half || Math.abs(other.y - y) >= line - .01)) ?? center;
            labels.push({ x: lx, y: ly, half });
            ctx.strokeText(text, lx, ly);
            ctx.fillText(text, lx, ly);
        };

        for (const place of getZonePlaceLabels(zoneId)) drawLabel(localizeText(place.name), place.x, place.y);
        for (const { to, x, y } of map.portals) drawLabel(`→ ${t(`mode.${to}` as MessageKey)}`, x, y - (cpR * 2 + labelFontPx * .7) / fit);
        ctx.restore();

        const blinded = (state.selfEffectMask & EFFECT_BIT_BY_ID.blind) !== 0;
        if (blinded) return;

        for (const {x,y} of state.superMarkers.values()) drawSuperMarker(ctx,toX(x),toY(y),cpR*1.9);

        // 3. Squad mates
        const mates = state.squad?.markers;
        if (mates && mates.length > 0) {
            const r = Math.max(5.5 * dpr, minSide * 0.013);
            const mateFont = Math.max(10, Math.min(12.5, Math.min(cssW, cssH) * 0.022)) * dpr;
            ctx.save();
            ctx.font = `700 ${mateFont}px Ubuntu, "Noto Sans CJK SC", "PingFang SC", "Microsoft YaHei", sans-serif`;
            ctx.textAlign = "center";
            ctx.textBaseline = "bottom";
            ctx.lineJoin = "round";
            for (const mate of mates) {
                const mx = toX(mate.x);
                const my = toY(mate.y);
                ctx.beginPath();
                ctx.moveTo(mx, my - r);
                ctx.lineTo(mx + r, my);
                ctx.lineTo(mx, my + r);
                ctx.lineTo(mx - r, my);
                ctx.closePath();
                ctx.fillStyle = "#ffe869";
                ctx.fill();
                ctx.strokeStyle = "#14181e";
                ctx.lineWidth = 2 * dpr;
                ctx.stroke();

                if (mate.beacon?.ready !== undefined) {
                    const bSize = Math.max(10 * dpr, r * 1.55);
                    drawMapBeaconMark(ctx, mx + r * 1.45, my - r * 0.08, bSize, mate.beacon.ready === 0);
                }

                if (mate.name) {
                    const halfW = ctx.measureText(mate.name).width * 0.5 + 6 * dpr;
                    const nx = Math.max(halfW, Math.min(bw - halfW, mx));
                    const ny = Math.max(mateFont + 4 * dpr, my - r - 3 * dpr);
                    ctx.lineWidth = Math.max(2.6 * dpr, mateFont * 0.26);
                    ctx.strokeStyle = "#14181e";
                    ctx.fillStyle = "#ffe869";
                    ctx.strokeText(mate.name, nx, ny);
                    ctx.fillText(mate.name, nx, ny);
                }
            }
            ctx.restore();
        }

        // 4. Player position & heading (unmistakable high-contrast arrow)
        const player = state.getPlayer();
        if (player) {
            const px = toX(player.worldX);
            const py = toY(player.worldY);
            const unit = Math.max(7.5 * dpr, minSide * 0.021);
            ctx.save();
            ctx.translate(px, py);
            ctx.rotate(player.worldAngle);
            ctx.beginPath();
            ctx.moveTo(unit * 1.15, 0);
            ctx.lineTo(-unit * 0.78, unit * 0.78);
            ctx.lineTo(-unit * 0.36, 0);
            ctx.lineTo(-unit * 0.78, -unit * 0.78);
            ctx.closePath();
            ctx.fillStyle = "#ffffff";
            ctx.strokeStyle = "#11151a";
            ctx.lineWidth = Math.max(2.6 * dpr, unit * 0.34);
            ctx.lineJoin = "round";
            ctx.stroke();
            ctx.fill();
            ctx.restore();
        }
    }
}
