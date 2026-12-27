import { PORTAL } from "../../../shared/src/expedition";
import { EXPEDITION } from "../../../shared/src/catalog/expedition";
import type { Biome, ZoneId } from "../../../shared/src/layeredMap";
import type { ZoneMap } from "../../../shared/src/zoneMap";
import { t, type MessageKey } from "../i18n";
import { GROUND } from "./groundLooks";
import type { TextCache } from "./textCache";

const PI2 = Math.PI * 2;
const ARMS = 5;
export const PORTAL_COLOR = "#8f63ee";
const DARK = "#4b2f8c", INNER = "#6a45bd", LIGHT = "#b79bff";

type PortalStyle = "swirl" | "anthillIn" | "anthillOut" | "pyramidIn" | "pyramidOut";

/** Picks the portal look: Anthill mound, Pyramid pylon gate, or the spinning Colosseum swirl. */
export function portalStyle(to: ZoneId, map: Pick<ZoneMap, "map">): PortalStyle {
    if (to === "anthill") return "anthillIn";
    if (to === "pyramid") return "pyramidIn";
    const first = map.map.biomes[0];
    if (to === "fields" && first === "nestsoil") return "anthillOut";
    if (to === "wastes" && first === "tombway") return "pyramidOut";
    return "swirl";
}

/** One arm of the swirl, from the rim to the middle. */
const makeArm = (): Path2D => {
    const path = new Path2D(), steps = 18, r = PORTAL.radius - 34;
    const at = (t: number, lead: number): [number, number] => {
        const radius = r * (1 - t) + 26 * t, angle = t * 2.5 + lead * (1 - t);
        return [radius * Math.cos(angle), radius * Math.sin(angle)];
    };
    path.moveTo(...at(0, 0));
    for (let i = 1; i <= steps; i++) path.lineTo(...at(i / steps, 0));
    for (let i = steps; i >= 0; i--) path.lineTo(...at(i / steps, .62));
    path.closePath();
    return path;
};

/** Scalloped organic earthen mound outline for the Anthill entrance and exit. */
const makeMound = (radius: number, lobes = 9): Path2D => {
    const path = new Path2D();
    for (let i = 0; i < lobes; i++) {
        const j = (i + 1) % lobes;
        const a0 = i * PI2 / lobes, a1 = (i + 1) * PI2 / lobes, am = (a0 + a1) / 2;
        const r0 = radius * (.95 + .07 * Math.sin(i * 2.1)), r1 = radius * (.95 + .07 * Math.sin(j * 2.1));
        const rm = radius * (1.1 + .05 * Math.cos(i * 1.7));
        if (i === 0) path.moveTo(r0 * Math.cos(a0), r0 * Math.sin(a0));
        path.quadraticCurveTo(rm * Math.cos(am), rm * Math.sin(am), r1 * Math.cos(a1), r1 * Math.sin(a1));
    }
    path.closePath();
    return path;
};

function drawChevron(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, size: number, fill: string, stroke: string, lineWidth = 8): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(-size * .55, -size * .72);
    ctx.lineTo(size * .7, 0);
    ctx.lineTo(-size * .55, size * .72);
    ctx.lineTo(-size * .14, 0);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = "round";
    ctx.stroke();
    ctx.fill();
    ctx.restore();
}

/** Flat florr-style Anthill mound: packed-earth crater, clay pellets and dark burrow (or sunlit meadow shaft on exit). */
function drawAnthillPortal(
    ctx: CanvasRenderingContext2D,
    mound: Path2D,
    outerMound: Path2D,
    midMound: Path2D,
    exit: boolean,
    now: number,
    still: boolean
): void {
    const line = "#442a16";
    ctx.lineJoin = ctx.lineCap = "round";

    // Low-contrast wide earthen apron around the Fields entrance (r ~ 420) for distant readability without distracting combat
    if (!exit) {
        ctx.fillStyle = "#b27d50";
        ctx.strokeStyle = "#9c6a40";
        ctx.lineWidth = 10;
        ctx.fill(outerMound);
        ctx.stroke(outerMound);

        ctx.fillStyle = "#bc8759";
        ctx.strokeStyle = "#a37044";
        ctx.lineWidth = 8;
        ctx.fill(midMound);
        ctx.stroke(midMound);

        // Subtle flat radial earth ribs and scattered clay flecks across the outer slope
        ctx.strokeStyle = "#a57247";
        ctx.lineWidth = 7;
        for (let k = 0; k < 8; k++) {
            const a = k * PI2 / 8 + .22;
            ctx.beginPath();
            ctx.moveTo(256 * Math.cos(a), 256 * Math.sin(a));
            ctx.lineTo(368 * Math.cos(a), 368 * Math.sin(a));
            ctx.stroke();
        }
        const specks: readonly [number, number, number, string][] = [
            [-334, -148, 22, "#c69264"], [322, -162, 18, "#a67247"], [352, 92, 24, "#c69264"],
            [-298, 214, 20, "#a67247"], [86, 344, 21, "#c69264"], [-116, -342, 19, "#a67247"],
            [184, 306, 16, "#a67247"], [-358, 36, 17, "#c69264"],
        ];
        ctx.strokeStyle = "#96643c";
        ctx.lineWidth = 5;
        for (const [px, py, pr, col] of specks) {
            ctx.beginPath();
            ctx.arc(px, py, pr, 0, PI2);
            ctx.fillStyle = col;
            ctx.fill();
            ctx.stroke();
        }
    }

    // Outer earthen mound base with uniform dark outline
    ctx.fillStyle = "#b47a49";
    ctx.strokeStyle = line;
    ctx.lineWidth = 14;
    ctx.fill(mound);
    ctx.stroke(mound);

    // Sculpted earth-clod pellets perched along the outer slope
    const pellets: readonly [number, number, number, string][] = [
        [-198, -108, 30, "#c8905c"], [192, -118, 26, "#9e683b"], [214, 72, 32, "#c8905c"],
        [-184, 134, 28, "#9e683b"], [34, 218, 24, "#c8905c"], [-58, -214, 25, "#9e683b"],
    ];
    for (const [px, py, pr, col] of pellets) {
        ctx.beginPath();
        ctx.arc(px, py, pr, 0, PI2);
        ctx.fillStyle = col;
        ctx.lineWidth = 10;
        ctx.fill();
        ctx.stroke();
    }

    // Upper stepped earthen crater rim + flat radial slope ridges
    ctx.beginPath();
    ctx.arc(0, 0, 180, 0, PI2);
    ctx.fillStyle = "#cf9763";
    ctx.lineWidth = 12;
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = "#9d683b";
    ctx.lineWidth = 9;
    for (let k = 0; k < 6; k++) {
        const a = k * PI2 / 6 + .35;
        ctx.beginPath();
        ctx.moveTo(132 * Math.cos(a), 132 * Math.sin(a));
        ctx.lineTo(172 * Math.cos(a), 172 * Math.sin(a));
        ctx.stroke();
    }

    // Inner collar around the burrow mouth
    ctx.beginPath();
    ctx.arc(0, 0, 128, 0, PI2);
    ctx.fillStyle = "#8d5a2e";
    ctx.strokeStyle = line;
    ctx.lineWidth = 12;
    ctx.fill();
    ctx.stroke();

    if (exit) {
        // Sunlit upward shaft opening back to the Fields meadow
        const rings: readonly [number, number, number, string][] = [
            [0, 0, 110, "#5ca64b"],
            [0, -8, 86, GROUND.meadow.base],
            [0, -14, 52, "#a3de83"],
        ];
        for (const [ox, oy, rr, col] of rings) {
            ctx.beginPath();
            ctx.arc(ox, oy, rr, 0, PI2);
            ctx.fillStyle = col;
            ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(0, 0, 110, 0, PI2);
        ctx.strokeStyle = "#2b4d24";
        ctx.lineWidth = 12;
        ctx.stroke();
        // Flat grass tufts along the sunlit mouth rim
        ctx.fillStyle = "#488f46";
        ctx.strokeStyle = "#2b4d24";
        ctx.lineWidth = 7;
        for (let k = 0; k < 4; k++) {
            const a = k * Math.PI / 2 + .55;
            ctx.beginPath();
            ctx.ellipse(98 * Math.cos(a), 98 * Math.sin(a), 20, 10, a + Math.PI / 2, 0, PI2);
            ctx.fill();
            ctx.stroke();
        }
    } else {
        // Deep subterranean burrow with stepped descending clay walls
        const rings: readonly [number, number, number, string][] = [
            [0, 0, 110, "#2f1c0f"],
            [0, 12, 78, "#211309"],
            [0, 22, 46, "#140b05"],
        ];
        for (const [ox, oy, rr, col] of rings) {
            ctx.beginPath();
            ctx.arc(ox, oy, rr, 0, PI2);
            ctx.fillStyle = col;
            ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(0, 0, 110, 0, PI2);
        ctx.strokeStyle = "#3a210e";
        ctx.lineWidth = 12;
        ctx.stroke();
    }

    // Crisp flat directional entry chevrons on the collar (subtle pulse when motion enabled)
    const bob = still ? 0 : Math.sin(now / 420) * 7;
    const dist = exit ? 156 + bob : 156 - bob;
    for (let k = 0; k < 4; k++) {
        const a = k * Math.PI / 2;
        drawChevron(
            ctx,
            dist * Math.cos(a),
            dist * Math.sin(a),
            exit ? a : a + Math.PI,
            24,
            exit ? "#e3f7c0" : "#f5d78e",
            exit ? "#2b4d24" : line,
            8
        );
    }
}

/** Flat florr-style Pyramid Pylon Gate: twin sandstone towers, winged-sun lintel and stepped stone stairs. */
function drawPyramidPortal(ctx: CanvasRenderingContext2D, exit: boolean, now: number, still: boolean): void {
    const line = "#3c2d18";
    const stone = exit ? "#bfa471" : "#ceb179";
    const crown = exit ? "#d2b884" : "#dfc38c";
    const base = exit ? "#a38859" : "#b59966";
    ctx.lineJoin = ctx.lineCap = "round";

    // Low-contrast stepped sandstone plinth & widening approach stairs around the Wastes entrance for distant readability
    if (!exit) {
        // Outer broad sandstone terrace
        ctx.fillStyle = "#b59a6a";
        ctx.strokeStyle = "#957b4f";
        ctx.lineWidth = 9;
        ctx.beginPath();
        ctx.rect(-376, -278, 752, 544);
        ctx.fill();
        ctx.stroke();
        // Inner stepped stone plinth
        ctx.fillStyle = "#c1a676";
        ctx.strokeStyle = "#9d8356";
        ctx.lineWidth = 8;
        ctx.beginPath();
        ctx.rect(-316, -242, 632, 466);
        ctx.fill();
        ctx.stroke();
        // Subtle mitered plinth flagstone joints
        ctx.strokeStyle = "#a2885b";
        ctx.lineWidth = 6;
        for (const sx of [-1, 1]) {
            ctx.beginPath();
            ctx.moveTo(sx * 316, -242);
            ctx.lineTo(sx * 376, -278);
            ctx.moveTo(sx * 316, 224);
            ctx.lineTo(sx * 376, 266);
            ctx.stroke();
        }
        // Three widening flat sandstone approach steps descending south from the pylon doorway
        const approach: readonly [number, number, number, string][] = [
            [188, 56, 192, "#cbb07e"],
            [244, 58, 236, "#c1a675"],
            [302, 60, 280, "#b69a6a"],
        ];
        for (const [sy, sh, hw, col] of approach) {
            ctx.fillStyle = col;
            ctx.strokeStyle = "#92794e";
            ctx.lineWidth = 8;
            ctx.beginPath();
            ctx.rect(-hw, sy, hw * 2, sh);
            ctx.fill();
            ctx.stroke();
            // Subtle flagstone paver seams along each step
            ctx.strokeStyle = "#9f8558";
            ctx.lineWidth = 5;
            for (const sx of [-hw * .48, hw * .48]) {
                ctx.beginPath();
                ctx.moveTo(sx, sy + 4);
                ctx.lineTo(sx, sy + sh - 4);
                ctx.stroke();
            }
        }
    }

    // Stepped sandstone gateway foundation terrace
    ctx.fillStyle = base;
    ctx.strokeStyle = line;
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.rect(-254, -206, 508, 396);
    ctx.fill();
    ctx.stroke();

    // Central recessed tomb doorway & stepped stone stairs
    ctx.fillStyle = exit ? "#6e5938" : "#21180e";
    ctx.beginPath();
    ctx.rect(-116, -142, 232, 326);
    ctx.fill();
    ctx.stroke();

    const steps: readonly string[] = exit
        ? ["#8c734b", "#aa8f60", "#c9ae79", GROUND.desert.base, "#f3e1b0"]
        : ["#c5a872", "#a28757", "#79623c", "#4d3d25", "#241b10"];
    const stepH = 64;
    for (let i = 0; i < steps.length; i++) {
        // Entrance descends north (bottom-to-top); exit brightens south (top-to-bottom)
        const y = exit ? -138 + i * stepH : 118 - i * stepH;
        const inset = exit ? 0 : i * 4;
        ctx.fillStyle = steps[i];
        ctx.fillRect(-108 + inset, y, 216 - inset * 2, stepH);
        ctx.strokeStyle = line;
        ctx.lineWidth = 8;
        ctx.beginPath();
        ctx.moveTo(-108 + inset, y);
        ctx.lineTo(108 - inset, y);
        ctx.stroke();
    }

    // Twin symmetrical battered sandstone pylon towers flanking left & right
    for (const s of [-1, 1]) {
        const l = s < 0 ? -246 : 118, w = 128;
        ctx.fillStyle = stone;
        ctx.strokeStyle = line;
        ctx.lineWidth = 13;
        ctx.beginPath();
        ctx.rect(l, -184, w, 362);
        ctx.fill();
        ctx.stroke();
        // Raised top cornice cap
        ctx.fillStyle = crown;
        ctx.lineWidth = 9;
        ctx.beginPath();
        ctx.rect(l + 18, -158, w - 36, 308);
        ctx.fill();
        ctx.stroke();
        // Lapis-teal & gold temple inlay band on each pylon crown
        ctx.fillStyle = "#4f7d80";
        ctx.fillRect(l + 34, -108, w - 68, 208);
        ctx.strokeRect(l + 34, -108, w - 68, 208);
        ctx.fillStyle = "#dfb54f";
        ctx.beginPath();
        ctx.moveTo(l + w / 2, -46);
        ctx.lineTo(l + w / 2 + 22, -4);
        ctx.lineTo(l + w / 2, 38);
        ctx.lineTo(l + w / 2 - 22, -4);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
    }

    // North bridging lintel beam crowned with an original flat winged-sun keystone emblem
    ctx.fillStyle = crown;
    ctx.strokeStyle = line;
    ctx.lineWidth = 13;
    ctx.beginPath();
    ctx.rect(-238, -220, 476, 82);
    ctx.fill();
    ctx.stroke();
    // Flat geometric lapis wings
    ctx.fillStyle = "#528487";
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.moveTo(-172, -180);
    ctx.lineTo(-56, -204);
    ctx.lineTo(56, -204);
    ctx.lineTo(172, -180);
    ctx.lineTo(132, -152);
    ctx.lineTo(-132, -152);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Central gold sun disc
    ctx.beginPath();
    ctx.arc(0, -179, 32, 0, PI2);
    ctx.fillStyle = "#eab949";
    ctx.fill();
    ctx.stroke();

    // Crisp flat directional entry chevrons on the stair mouth
    const shift = still ? 0 : Math.sin(now / 420) * 8;
    const cy = exit ? 136 + shift : 140 - shift;
    drawChevron(
        ctx,
        0,
        cy,
        exit ? Math.PI / 2 : -Math.PI / 2,
        28,
        exit ? "#fff2b8" : "#f4ce63",
        line,
        9
    );
}

interface View {
    readonly camX: number;
    readonly camY: number;
    readonly scale: number;
    readonly width: number;
    readonly height: number;
    readonly dpr: number;
}

/** Renders zone portals: Anthill mound, Pyramid pylon gate, or spinning Colosseum swirl, with hold ring and destination label. */
export class Portals {
    private arm: Path2D | undefined;
    private mound: Path2D | undefined;
    private outerMound: Path2D | undefined;
    private midMound: Path2D | undefined;
    /** Since when the own tank stands in one; it has to come from outside. */
    private entered: number | null = null;
    private outside = false;

    public draw(ctx: CanvasRenderingContext2D, map: ZoneMap, tank: { x: number; y: number } | null, now: number, still: boolean, text: TextCache, view: View, hasSquad: boolean): void {
        const { portals } = map;
        const { camX, camY, scale, width, height, dpr } = view, { radius, holdMs } = PORTAL;
        const inside = tank !== null && portals.some((p) => Math.hypot(tank.x - p.x, tank.y - p.y) <= radius);
        if (!inside) {
            this.outside = tank !== null;
            this.entered = null;
        } else if (this.outside) this.entered ??= now;
        for (const { x, y, to } of portals) {
            const style = portalStyle(to, map);
            const sx = (x - camX) * scale + width / 2, sy = (y - camY) * scale + height / 2, reach = (radius + 310) * scale;
            if (sx < -reach || sx > width + reach || sy < -reach - 60 || sy > height + reach) continue;
            ctx.save();
            ctx.setTransform(dpr * scale, 0, 0, dpr * scale, sx * dpr, sy * dpr);
            if (style === "anthillIn" || style === "anthillOut") {
                this.mound ??= makeMound(232, 9);
                this.outerMound ??= makeMound(416, 11);
                this.midMound ??= makeMound(326, 10);
                drawAnthillPortal(ctx, this.mound, this.outerMound, this.midMound, style === "anthillOut", now, still);
            } else if (style === "pyramidIn" || style === "pyramidOut") {
                drawPyramidPortal(ctx, style === "pyramidOut", now, still);
            } else {
                this.arm ??= makeArm();
                const disc = (r: number, color: string) => {
                    ctx.beginPath();
                    ctx.arc(0, 0, r, 0, PI2);
                    ctx.fillStyle = color;
                    ctx.fill();
                };
                disc(radius + 13, DARK);
                disc(radius, PORTAL_COLOR);
                disc(radius - 16, DARK);
                disc(radius - 28, INNER);
                const turn = still ? 0 : now / 2600;
                for (let i = 0; i < ARMS; i++) {
                    ctx.save();
                    ctx.rotate(turn + (i * PI2) / ARMS);
                    ctx.fillStyle = i % 2 ? PORTAL_COLOR : LIGHT;
                    ctx.fill(this.arm);
                    ctx.restore();
                }
                disc(46, DARK);
                disc(34, GROUND[NEXT_GROUND[to]].base);
            }
            const waited = this.entered === null || !tank || Math.hypot(tank.x - x, tank.y - y) > radius ? 0 : Math.min(1, (now - this.entered) / holdMs);
            if (waited) {
                const ringR = style === "swirl" ? radius + 34 : radius + 92;
                ctx.beginPath();
                ctx.arc(0, 0, ringR, -Math.PI / 2, -Math.PI / 2 + waited * PI2);
                ctx.lineCap = "round";
                if (style !== "swirl") {
                    ctx.strokeStyle = "#2b1d0f";
                    ctx.lineWidth = 24;
                    ctx.stroke();
                }
                ctx.strokeStyle = "#ffffff";
                ctx.lineWidth = 14;
                ctx.stroke();
            }
            ctx.restore();
            const labelOffset = style === "pyramidIn" ? radius + 160 : style === "swirl" ? radius + 62 : radius + 118;
            const outline = style === "anthillIn" || style === "anthillOut" ? "#3a2210"
                : style === "pyramidIn" || style === "pyramidOut" ? "#332412" : "#2a1d4a";
            text.drawOutlined(ctx, t(`mode.${to}` as MessageKey), sx, sy - labelOffset * scale, Math.max(13, 58 * scale), "#ffffff", outline, .24, "center");
            if (hasSquad && EXPEDITION.solo.includes(to)) text.drawOutlined(ctx, t("portal.leavesSquad"), sx, sy + (radius + 92) * scale, Math.max(12, 42 * scale), "#ffd34d", "#2a1d4a", .24, "center");
        }
    }
}

/** What one sees through a portal: the ground at the entrance of that map. */
const NEXT_GROUND: Readonly<Record<ZoneId, Biome>> = {
    fields: "meadow", wastes: "desert", ruins: "relic", citadel: "fort", colosseum: "pit",
    stormheights: "windridge", frozensea: "packice", firstforge: "ashkiln",
    anthill: "nestsoil", pyramid: "tombway",
};
