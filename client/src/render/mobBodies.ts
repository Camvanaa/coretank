import { RARITIES } from "../../../shared/src";
import { EXPEDITION, mobAuraRadius, type Species } from "../../../shared/src/catalog/expedition";
import { bakeSurface, canvasEpoch, createTrackedCanvas, releaseCanvasBacking, releaseSurface, type CachedSurface } from "./canvasGuard";

/**
 * florr.io-inspired unit-space outline width (`r = 1`) for an expedition mob body.
 * Keeps `borderWidth / renderSize` on tiny swarm mobs while preventing large-radius mobs,
 * Bosses, and high-rarity scaled bodies from thinning into razor-fine hairlines.
 */
export const FLORR_MIN_MOB_UNIT_BORDER = 0.135;
export function florrMobUnitBorder(renderBorderWidth: number, renderSize: number): number {
    return renderSize > 0 ? Math.max(renderBorderWidth / renderSize, FLORR_MIN_MOB_UNIT_BORDER) : FLORR_MIN_MOB_UNIT_BORDER;
}
import { PIT_SHOTS } from "./pitGear";
import { ROCKETS, ROUNDS } from "./mobRounds";
import { SUPER_LOOKS } from "./superLooks";
import { addBlade, addLine, addLobes, addLoop, addPolygon, circle } from "./groundShapes";
import { both, box, discs, part, shape, type BodyColors, type BodyPart, type MobBody, type Surroundings } from "./mobParts";
import { zoneForgeSlab, zoneMobBuilder, zoneMobLooks, zoneMobRound, zoneMobsRevision } from "./zoneMobs";

export type { BodyColors, MobBody };

const CHARCOAL = 0x333333;
const CHARCOAL_RIM = 0x242424;
const oval = (x: number, y: number, a: number, b: number, turn = 0) => (path: Path2D): void => {
    path.ellipse(x, y, a, b, turn, 0, 2 * Math.PI);
};

const florrTires = (specs: readonly (readonly [number, number, number, number])[]): BodyPart =>
    part(CHARCOAL, both((path, side) => {
        for (const [x, w, yOff, h] of specs) path.roundRect(x, side * yOff - h / 2, w, h, h * 0.36);
    }), { outline: CHARCOAL_RIM, width: 0.85 });

function addCapsule(path: Path2D, x0: number, y0: number, x1: number, y1: number, r: number): void {
    const dx = x1 - x0, dy = y1 - y0;
    if (Math.hypot(dx, dy) < 1e-5) {
        path.moveTo(x0 + r, y0);
        path.arc(x0, y0, r, 0, 2 * Math.PI);
        return;
    }
    const a = Math.atan2(dy, dx);
    path.moveTo(x0 + r * Math.cos(a + Math.PI / 2), y0 + r * Math.sin(a + Math.PI / 2));
    path.arc(x0, y0, r, a + Math.PI / 2, a + 1.5 * Math.PI);
    path.arc(x1, y1, r, a - Math.PI / 2, a + Math.PI / 2);
    path.closePath();
}

function addBowedPolygon(path: Path2D, cx: number, cy: number, sides: number, turn: number, rCorner: number, bulge = 1.08): void {
    const pts = Array.from({ length: sides }, (_, i) => [cx + rCorner * Math.cos(turn + i * 2 * Math.PI / sides), cy + rCorner * Math.sin(turn + i * 2 * Math.PI / sides)] as const);
    const rMid = rCorner * Math.cos(Math.PI / sides) * bulge;
    path.moveTo(pts[0][0], pts[0][1]);
    for (let i = 0; i < sides; i++) {
        const next = pts[(i + 1) % sides];
        const midA = turn + (i + 0.5) * 2 * Math.PI / sides;
        path.quadraticCurveTo(cx + rMid * Math.cos(midA), cy + rMid * Math.sin(midA), next[0], next[1]);
    }
    path.closePath();
}

function addRosette(path: Path2D, lobes: number, rTip: number, rWaist: number, turn = 0): void {
    const step = (2 * Math.PI) / lobes;
    const at = (ang: number, rad: number): [number, number] => [rad * Math.cos(ang), rad * Math.sin(ang)];
    path.moveTo(...at(turn - step * 0.5, rWaist));
    for (let i = 0; i < lobes; i++) {
        const a = turn + i * step;
        path.quadraticCurveTo(...at(a - step * 0.24, rTip * 1.14), ...at(a, rTip));
        path.quadraticCurveTo(...at(a + step * 0.24, rTip * 1.14), ...at(a + step * 0.5, rWaist));
    }
    path.closePath();
}

/** Lighter than the grove it grows in. */
export const LEAF = 0x8ad468;
const STONE = [1, 0.93, 1.04, 0.9, 1.02, 0.95, 1, 0.9, 1.05];
const BOULDER_RADII = [1.03, 0.96, 1.05, 0.93, 1.01, 0.95, 1.04, 0.92, 1.02, 0.95, 0.99];

const JAW = 0x7a5230;
/** One of a pair of jaws in front of the head, `open` wide. */
const jaws = (open: number): BodyPart => part(JAW, both((path, side) => {
    path.moveTo(0.35, side * (0.22 + 0.3 * open));
    path.quadraticCurveTo(1.35, side * (0.45 + 1.35 * open), 2.3, side * (0.02 + 0.5 * open));
    path.quadraticCurveTo(1.4, side * (0.12 + 0.75 * open), 0.7, side * (0.02 + 0.1 * open));
    path.closePath();
}), { outline: 0x46301b });

/** Four steps down to the middle. */
const funnel: Surroundings = {
    radius: (size) => mobAuraRadius("antlion", size), shown: 2.75,
    draw(ctx, radius, _now, { fill }) {
        for (const [share, color] of [[1, 0xc9ab69], [0.76, 0xb79655], [0.53, 0xa08045], [0.32, 0x866838]] as const) {
            const path = new Path2D();
            addPolygon(path, 0, 0, 22, share, (i) => radius * share * (1 - 0.022 * (1 + Math.sin(i * 2.4 + share * 9))));
            ctx.fillStyle = fill(color);
            ctx.fill(path);
            if (share < 1) continue;
            // Where the sand begins to slide has to be plain on dunes of any shade
            ctx.strokeStyle = fill(0xa58548);
            ctx.lineWidth = radius * 0.018;
            ctx.stroke(path);
        }
    },
};
/** Three rings of torn arcs that turn clockwise, as the storm moves tanks and shots. */
const whirl: Surroundings = {
    radius: (size) => mobAuraRadius("sandstorm", size), shown: EXPEDITION.sandstorm.radius / EXPEDITION.species.sandstorm.radius,
    draw(ctx, radius, now, { fill }) {
        ctx.lineCap = "round";
        for (const [share, color, speed] of [[0.91, 0xc2a059, 0.0011], [0.63, 0xad8a48, 0.0016], [0.35, 0x97763b, 0.0024]] as const) {
            const turn = share * 7 + now * speed;
            for (let i = 0; i < 3; i++) {
                ctx.beginPath();
                ctx.arc(0, 0, radius * share, turn + i * 2.094, turn + i * 2.094 + 1.35);
                ctx.strokeStyle = fill(color);
                ctx.lineWidth = radius * 0.18;
                ctx.stroke();
            }
        }
        ctx.fillStyle = fill(0x97763b);
        for (let i = 0; i < 5; i++) {
            const a = i * 1.26 + now * 0.0013, d = radius * (0.5 + 0.49 * ((i * 0.37) % 1)), s = radius * 0.035;
            ctx.fillRect(d * Math.cos(a) - s, d * Math.sin(a) - s, 2 * s, 2 * s);
        }
    },
};

/** Two broken rings that shrink towards a Magnet, as far as it draws shots. */
const pull: Surroundings = {
    radius: (size) => mobAuraRadius("magnet", size),
    draw(ctx, radius, now, { fill }) {
        const alpha = ctx.globalAlpha;
        ctx.strokeStyle = fill(0xd9483b);
        ctx.lineWidth = radius * 0.014;
        ctx.setLineDash([radius * 0.12, radius * 0.09]);
        for (const start of [0, 0.5]) {
            const way = (now * 0.0004 + start) % 1;
            ctx.globalAlpha = alpha * 0.42 * Math.min(1, 5 * way, 3 * (1 - way));
            ctx.beginPath();
            ctx.arc(0, 0, radius * (1 - 0.78 * way), 0, 2 * Math.PI);
            ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.globalAlpha = alpha;
    },
};

/** While its storm lasts, everything within reach is drawn in: short strokes that rush to the middle. */
const storm: Surroundings = {
    radius: (size) => mobAuraRadius("magnetStorm", size),
    draw(ctx, radius, now, { fill }) {
        const alpha = ctx.globalAlpha;
        ctx.lineCap = "round";
        ctx.lineWidth = radius * 0.02;
        for (let i = 0; i < 26; i++) {
            const a = i * 2.4, way = (now * 0.0011 + i * 0.37) % 1, r = radius * (1 - 0.85 * way);
            ctx.strokeStyle = fill(i % 2 ? 0xd9483b : 0x4f7fe0);
            ctx.globalAlpha = alpha * 0.75 * Math.min(1, 4 * way, 3 * (1 - way));
            ctx.beginPath();
            ctx.moveTo(r * Math.cos(a), r * Math.sin(a));
            ctx.lineTo((r - radius * 0.1) * Math.cos(a), (r - radius * 0.1) * Math.sin(a));
            ctx.stroke();
        }
        ctx.lineCap = "butt";
        ctx.globalAlpha = alpha;
    },
};

const EARTH = 0x7a6248;
/** The mound that a Burrower pushes up, under the tanks: it shakes, and cracks open before the drill comes out. */
const mound = (bursts: boolean): Surroundings => ({
    draw(ctx, radius, now, colors) {
        const shake = Math.sin(now * (bursts ? 0.06 : 0.02)) * 0.03, path = new Path2D(), size = bursts ? 1.12 : 0.92;
        addLobes(path, circle(0, 0, size * (0.86 + shake)), 0.36);
        ctx.save();
        ctx.scale(radius, radius);
        ctx.fillStyle = colors.fill(EARTH);
        ctx.fill(path);
        ctx.strokeStyle = colors.fill(0x4c3b29);
        ctx.lineWidth = 0.12;
        ctx.stroke(path);
        ctx.fillStyle = colors.fill(0x947a5c);
        ctx.fill(svgPath(MOUND_SPOTS));
        ctx.lineWidth = bursts ? 0.13 : 0.08;
        ctx.stroke(svgPath(bursts ? MOUND_CRACK_BURST : MOUND_CRACK_IDLE));
        ctx.restore();
    },
});

const svgPathCache = new Map<string, Path2D>();
function svgPath(d: string): Path2D {
    let p = svgPathCache.get(d);
    if (!p) svgPathCache.set(d, p = new Path2D(d));
    return p;
}

const MOUND_SPOTS = "M-.55 -.3a.2 .16 0 1 0 .4 0a.2 .16 0 1 0 -.4 0M.18 .38a.17 .13 0 1 0 .34 0a.17 .13 0 1 0 -.34 0";
const MOUND_CRACK_BURST = "M-.72 .1L-.3 -.08L-.05 .2L.3 -.05L.75 .12M-.05 .2L-.16 .68M.3 -.05L.2 -.62";
const MOUND_CRACK_IDLE = "M-.35 .02L-.05 .14L.2 -.08";
const MUD_SPOTS = "M-.42 -.3a.17 .12 0 1 0 .34 0a.17 .12 0 1 0 -.34 0M.12 .3a.13 .09 0 1 0 .26 0a.13 .09 0 1 0 -.26 0";
const CLOUD_SPOTS = "M-.5 -.2a.2 .2 0 1 0 .4 0a.2 .2 0 1 0 -.4 0M.1 .3a.26 .26 0 1 0 .52 0a.26 .26 0 1 0 -.52 0M.2 -.5a.13 .13 0 1 0 .26 0a.13 .13 0 1 0 -.26 0";
const ICE_GLINT = "M-.62 -.2L-.2 -.62L.06 -.62L-.62 .06Z";

/** One half of a Mimic, as it opens along the middle. */
const lid = (color: number, side: 1 | -1, open: number): BodyPart[] => [
    part(color, box(-0.88, side > 0 ? open : -0.88 - open, 1.76, 0.88, 0.18)),
    part(0x999999, box(-0.44, side * (0.44 + open) - 0.16, 0.88, 0.32, 0.06)),
];
const teeth = (open: number): BodyPart => part(0xffffff, both((path, side) => {
    for (let i = 0; i < 5; i++) shape([[-0.82 + i * 0.33, side * open], [-0.65 + i * 0.33, side * Math.max(0.02, open - 0.28)], [-0.48 + i * 0.33, side * open]])(path);
}), { outline: 0x9a9fa6, width: 0.45 });

/** The shards of a Crystal Cluster: where they stand, how they lean, their size and colour. */
const SHARDS = [
    [-0.56, 0.3, -0.72, 0.72, 0xe07ad9], [0.56, 0.34, 0.72, 0.72, 0x6fd3da], [-0.3, 0.06, -0.3, 0.94, 0xa77bea],
    [0.32, 0.1, 0.34, 0.9, 0xe07ad9], [0, 0.2, 0, 1.14, 0x6fd3da],
] as const;
/** What a Tombstone calls. */
const RISING = 0x8ff0cf;

const BOLTS = ["spear", "short", "arrow"] as const;
/** Radius-accurate flat placeholder used only while `zones.<hash>.js` is still loading. */
const fallbackMobBody = (color: number): MobBody => ({
    reach: 1.08,
    parts: [
        part(color, (path) => addPolygon(path, 0, 0, 8, Math.PI / 8, 1.0)),
        part(0xffffff, discs([0, 0, 0.3]), { outline: "none" }),
    ],
});
/** `action`: what it does just now, for the mobs that look different then. `color`: that of its rarity. */
const BUILDERS: Partial<Record<Species, (action: string, color: number) => MobBody>> = {
    icePillar: (action, color) => action === "slab"
        ? (zoneForgeSlab() ?? fallbackMobBody(color))
        : (zoneMobBuilder("icePillar")?.(action, color) ?? fallbackMobBody(color)),
    blade: PIT_SHOTS.blade,
    bolt: (action) => PIT_SHOTS[BOLTS.find((look) => look === action) ?? "bolt"](),
    rod: SUPER_LOOKS.rod,
    egg: action => SUPER_LOOKS.egg(action === "crack"),
    // A five-lobed emerald briar bush with woody thorns in its notches and capsule leaf veins
    thicket: () => ({ reach: 1.16, parts: [
        part(0x3b2c24, (path) => {
            for (let i = 0; i < 5; i++) {
                const a = ((i + 0.5) * 2 * Math.PI) / 5;
                addBlade(path, 0.62 * Math.cos(a), 0.62 * Math.sin(a), a, 0.5, 0.135, 0.05);
            }
        }, { outline: 0x241914, width: 0.78 }),
        part(0x32a852, (path) => addRosette(path, 5, 1.04, 0.72), { outline: 0x1e6b32 }),
        part(0x52c46e, (path) => addRosette(path, 5, 0.76, 0.48), { outline: "none" }),
        part(0x217839, (path) => {
            for (let i = 0; i < 5; i++) {
                const a = (i * 2 * Math.PI) / 5, c = Math.cos(a), s = Math.sin(a), nx = -s, ny = c;
                const pt = (u: number, v: number): [number, number] => [u * c + v * nx, u * s + v * ny];
                addCapsule(path, ...pt(0.14, 0), ...pt(0.84, 0), 0.044);
                addCapsule(path, ...pt(0.42, 0), ...pt(0.64, 0.2), 0.033);
                addCapsule(path, ...pt(0.42, 0), ...pt(0.64, -0.2), 0.033);
            }
            discs([0, 0, 0.1])(path);
        }, { outline: "none" }),
    ] }),
    // A crystal-aqua glass sphere with a cat's-eye ribbon and Bubble-style specular glint
    marble: () => ({ reach: 1.08, parts: [
        part(0x76d1de, discs([0, 0, 1]), { outline: 0x428a96 }),
        part(0x55b4c4, (path) => {
            path.arc(0, 0, 0.88, -0.35, 2.25);
            path.quadraticCurveTo(0.26, 0.24, 0.83, -0.3);
            path.closePath();
        }, { outline: "none" }),
        part(0x2d7b8a, (path) => {
            path.moveTo(-0.62, 0.24);
            path.bezierCurveTo(-0.26, -0.52, 0.26, 0.52, 0.68, -0.18);
            path.bezierCurveTo(0.32, 0.72, -0.22, -0.22, -0.62, 0.24);
            path.closePath();
        }, { outline: "none" }),
        part(0xc9f9ff, (path) => {
            path.moveTo(-0.46, 0.14);
            path.bezierCurveTo(-0.14, -0.34, 0.18, 0.34, 0.52, -0.1);
            path.bezierCurveTo(0.22, 0.46, -0.12, -0.12, -0.46, 0.14);
            path.closePath();
        }, { outline: "none" }),
        part(0xffffff, (path) => {
            path.moveTo(-0.36 + 0.26 * Math.cos(-0.72), -0.38 + 0.26 * Math.sin(-0.72));
            path.ellipse(-0.36, -0.38, 0.26, 0.14, -0.72, 0, 2 * Math.PI);
            discs([-0.14, -0.56, 0.075], [0.42, 0.38, 0.065])(path);
        }, { outline: "none" }),
    ] }),
    // A red combine tractor behind a wide bar of curved sickle blades (trailing 2 parts sliced by pitWarnings.ts)
    harvester: (action) => ({ reach: 1.24, parts: [
        florrTires([[-0.98, 0.56, 0.72, 0.34], [-0.18, 0.46, 0.68, 0.3]]),
        part(0xe0503a, (path) => {
            path.moveTo(-0.94, -0.64);
            path.quadraticCurveTo(-0.2, -0.68, 0.4, -0.54);
            path.quadraticCurveTo(0.52, 0, 0.4, 0.54);
            path.quadraticCurveTo(-0.2, 0.68, -0.94, 0.64);
            path.quadraticCurveTo(-1.12, 0.58, -1.1, 0);
            path.quadraticCurveTo(-1.12, -0.58, -0.94, -0.64);
            path.closePath();
        }, { outline: 0x942c1d }),
        part(0xf57762, box(-0.96, -0.44, 1.18, 0.88, 0.16), { outline: "none" }),
        part(0x942c1d, (path) => {
            for (const x of [-0.88, -0.74, -0.6]) addCapsule(path, x, -0.28, x, 0.28, 0.032);
        }, { outline: "none" }),
        part(CHARCOAL, discs([0.14, 0.34, 0.11]), { outline: CHARCOAL_RIM, width: 0.75 }),
        part(0xffe07d, box(-0.46, -0.4, 0.66, 0.8, 0.18), { outline: 0xa67f1e, width: 0.85 }),
        part(0xcfeef8, (path) => {
            path.moveTo(-0.08, -0.3);
            path.quadraticCurveTo(0.18, -0.26, 0.16, 0);
            path.quadraticCurveTo(0.18, 0.26, -0.08, 0.3);
            path.closePath();
        }, { outline: 0x6999ad, width: 0.68 }),
        ...(action === "empty" ? [] : [
            part(0xeef2f7, (path) => {
                for (let i = 0; i < 6; i++) {
                    const y0 = -1.02 + i * 0.34;
                    path.moveTo(0.64, y0);
                    path.quadraticCurveTo(0.96, y0 + 0.06, 1.17, y0 + 0.17);
                    path.quadraticCurveTo(0.96, y0 + 0.28, 0.64, y0 + 0.34);
                    path.closePath();
                }
            }, { outline: 0x737b87, width: 0.78 }),
            part(0xbac2cf, box(0.36, -1.14, 0.38, 2.28, 0.14), { outline: 0x5c6470, width: 0.92 }),
        ]),
    ] }),
    // A carnivorous briar plant with barbed harpoon tendrils and a five-petal rose blossom heart
    snarevine: () => ({ reach: 1.26, parts: [
        part(0x1f522d, (path) => {
            for (const [a, reach, curl] of [[0, 1.24, 1], [2.09, 1.12, -1], [-2.09, 1.12, 1]] as const) {
                const c = Math.cos(a), s = Math.sin(a), nx = -s * curl, ny = c * curl;
                const pt = (u: number, v: number): [number, number] => [u * c + v * nx, u * s + v * ny];
                path.moveTo(...pt(0.42, -0.09));
                path.quadraticCurveTo(...pt(0.84, 0.24), ...pt(reach, 0.04));
                path.lineTo(...pt(reach - 0.18, -0.18));
                path.lineTo(...pt(reach - 0.14, -0.03));
                path.quadraticCurveTo(...pt(0.78, 0.06), ...pt(0.42, 0.09));
                path.closePath();
            }
        }, { outline: 0x13361c, width: 0.78 }),
        part(0x7ad459, (path) => {
            for (let i = 0; i < 6; i++) {
                const a = (i * Math.PI) / 3 + Math.PI / 6;
                addBlade(path, 0.2 * Math.cos(a), 0.2 * Math.sin(a), a, 0.88, 0.27, (i % 2 ? 1 : -1) * 0.035);
            }
        }, { outline: 0x2f6e20 }),
        part(0x28703f, (path) => addRosette(path, 6, 0.68, 0.52), { outline: 0x184727, width: 0.82 }),
        part(0xeb4d88, (path) => addRosette(path, 5, 0.48, 0.27), { outline: 0x941e4c, width: 0.82 }),
        part(0xff94bc, (path) => addRosette(path, 5, 0.31, 0.18), { outline: "none" }),
        part(0x5c102e, discs([0, 0, 0.16]), { outline: "none" }),
        part(0xffdf66, discs([0.03, -0.02, 0.075]), { outline: "none" }),
    ] }),
    // A wooden lake gunboat with three flared iron cannons on either broadside
    gunboat: () => ({ reach: 1.32, parts: [
        part(0x4a505c, both((path, side) => {
            for (const x of [-0.55, 0, 0.55]) {
                path.moveTo(x - 0.11, side * 0.42);
                path.lineTo(x - 0.15, side * 0.88);
                path.lineTo(x + 0.15, side * 0.88);
                path.lineTo(x + 0.11, side * 0.42);
                path.closePath();
            }
        }), { outline: CHARCOAL_RIM, width: 0.85 }),
        part(0xa86837, (path) => {
            path.moveTo(-1.12, -0.44);
            path.quadraticCurveTo(-0.18, -0.88, 1.28, 0);
            path.quadraticCurveTo(-0.18, 0.88, -1.12, 0.44);
            path.quadraticCurveTo(-1.2, 0, -1.12, -0.44);
            path.closePath();
        }, { outline: 0x693c1a }),
        part(0xdca365, (path) => {
            path.moveTo(-0.88, -0.28);
            path.quadraticCurveTo(-0.1, -0.56, 0.92, 0);
            path.quadraticCurveTo(-0.1, 0.56, -0.88, 0.28);
            path.closePath();
        }, { outline: 0x8c582b, width: 0.72 }),
        part(0xbd8144, (path) => {
            addCapsule(path, -0.74, -0.15, 0.44, -0.15, 0.026);
            addCapsule(path, -0.74, 0.15, 0.44, 0.15, 0.026);
        }, { outline: "none" }),
        part(0xf0f2f5, discs([-0.24, 0, 0.29]), { outline: 0x767e8c, width: 0.8 }),
        part(0x6c9eb5, (path) => {
            path.arc(-0.22, 0, 0.17, -1.05, 1.05);
            path.closePath();
        }, { outline: "none" }),
        part(0xffd54f, discs([0.58, 0, 0.135]), { outline: 0x996f14, width: 0.72 }),
    ] }),
    boulder: () => ({ reach: 1.12, parts: [
        part(0x88919e, (path) => addPolygon(path, 0, 0, BOULDER_RADII.length, 0.18, (i) => BOULDER_RADII[i]), { outline: 0x525963 }),
        part(0x6d7582, shape([[0.74, -0.2], [0.88, 0.28], [0.42, 0.82], [-0.28, 0.86], [-0.66, 0.46], [-0.12, 0.16], [0.34, 0.12]]), { outline: "none" }),
        part(0xaab4c2, shape([[-0.76, -0.18], [-0.46, -0.72], [0.22, -0.82], [0.64, -0.36], [0.24, -0.06], [-0.32, 0.04]]), { outline: "none" }),
        part(0xc8d1de, shape([[-0.4, -0.58], [0.16, -0.68], [0.34, -0.44], [-0.18, -0.34]]), { outline: "none" }),
        part(0x525963, (path) => {
            shape([[0.1, 0.14], [0.4, 0.42], [0.28, 0.78], [0.19, 0.46]])(path);
            shape([[-0.68, 0.24], [-0.28, 0.48], [-0.38, 0.56]])(path);
        }, { outline: "none" }),
    ] }),
    // A golden courier rig with an oil tailpipe and a strapped treasure crate on its bed
    courier: () => ({ reach: 1.24, parts: [
        florrTires([[-0.84, 0.52, 0.69, 0.31], [0.34, 0.48, 0.67, 0.3]]),
        part(CHARCOAL, box(-1.24, -0.16, 0.22, 0.32, 0.08), { outline: CHARCOAL_RIM, width: 0.75 }),
        part(0xf5b82e, (path) => {
            path.moveTo(-1.02, -0.62);
            path.lineTo(0.66, -0.62);
            path.quadraticCurveTo(1.12, -0.58, 1.14, 0);
            path.quadraticCurveTo(1.12, 0.58, 0.66, 0.62);
            path.lineTo(-1.02, 0.62);
            path.quadraticCurveTo(-1.14, 0.56, -1.12, 0);
            path.quadraticCurveTo(-1.14, -0.56, -1.02, -0.62);
            path.closePath();
        }, { outline: 0xa37110 }),
        part(0xfff4b2, both((path, side) => path.roundRect(0.98, side * 0.39 - 0.09, 0.13, 0.18, 0.05)), { outline: "none" }),
        part(0xcdebf7, (path) => {
            path.moveTo(0.42, -0.44);
            path.quadraticCurveTo(0.92, -0.36, 0.94, 0);
            path.quadraticCurveTo(0.92, 0.36, 0.42, 0.44);
            path.quadraticCurveTo(0.5, 0, 0.42, -0.44);
            path.closePath();
        }, { outline: 0x6494ab, width: 0.75 }),
        part(0xb8783c, box(-0.96, -0.47, 1.18, 0.94, 0.12), { outline: 0x73451b, width: 0.9 }),
        part(0x945b26, (path) => {
            addCapsule(path, -0.84, -0.35, 0.08, 0.35, 0.052);
            addCapsule(path, -0.84, 0.35, 0.08, -0.35, 0.052);
        }, { outline: "none" }),
        part(0xffde66, (path) => addBowedPolygon(path, -0.38, 0, 4, 0, 0.21, 1.05), { outline: 0x875c0e, width: 0.65 }),
    ] }),
    // Three concentric sheared rounded hexagons (florr Sandstorm eye grammar)
    sandstorm: () => ({ reach: 1.08, around: whirl, parts: [
        part(0xb08a46, (path) => addBowedPolygon(path, 0, 0, 6, 0, 1.03, 1.08), { outline: 0x6e5324 }),
        part(0x947136, (path) => addBowedPolygon(path, 0, 0, 6, 0.36, 0.68, 1.08), { outline: "none" }),
        part(0x705324, (path) => addBowedPolygon(path, 0, 0, 6, 0.72, 0.36, 1.08), { outline: "none" }),
    ] }),
    // Buried, only the tips of its shut jaws show; surfaced, curved desert carapace with dorsal median seam & dimples in rim shade
    antlion: (action) => ({ reach: action ? 2.4 : 1.25, around: funnel, parts: !action ? [
        part(0x634a28, (path) => path.ellipse(0.08, 0, 0.74, 0.52, 0, 0, 7), { outline: "none" }),
        part(JAW, both((path, side) => {
            path.moveTo(0.08, side * 0.32);
            path.quadraticCurveTo(0.76, side * 0.46, 1.26, side * 0.04);
            path.quadraticCurveTo(0.74, side * 0.16, 0.32, side * 0.06);
            path.closePath();
        }), { outline: 0x46301b, width: 0.82 }),
    ] : [
        jaws(action === "snap" ? 1.25 : 0.8),
        part(JAW, discs([-0.12, 0, 0.9]), { outline: 0x46301b }),
        part(0x46301b, (path) => {
            addCapsule(path, -0.74, 0, 0.06, 0, 0.052);
            path.moveTo(0.18, -0.48);
            path.quadraticCurveTo(-0.02, 0, 0.18, 0.48);
            path.quadraticCurveTo(0.08, 0, 0.18, -0.48);
            path.closePath();
            discs([-0.48, -0.34, 0.1], [-0.48, 0.34, 0.1], [-0.14, -0.44, 0.11], [-0.14, 0.44, 0.11])(path);
        }, { outline: "none" }),
        part(0x2b1d0f, discs([0.38, -0.32, 0.105], [0.38, 0.32, 0.105]), { outline: "none" }),
    ] }),
    // Packed snowball with soft blue-ice shadow crescent and frost glint
    snowball: () => ({ reach: 1.08, parts: [
        part(0xffffff, discs([0, 0, 1]), { outline: 0x7ea3b8 }),
        part(0xd4e7f2, (path) => {
            path.arc(0, 0, 0.88, -0.3, 2.25);
            path.quadraticCurveTo(0.24, 0.22, 0.84, -0.26);
            path.closePath();
        }, { outline: "none" }),
        part(0xc5ddeb, discs([0.26, 0.32, 0.2], [-0.42, 0.36, 0.14]), { outline: "none" }),
        part(0xffffff, discs([-0.34, -0.36, 0.22]), { outline: "none" }),
    ] }),
    // Bowed glacier hexagon behind a curved ice-plow blade, with a flared cryo-barrel
    icewright: () => ({ reach: 1.5, parts: [
        part(0x8f98a3, shape([[0.38, -0.24], [1.46, -0.28], [1.46, 0.28], [0.38, 0.24]]), { outline: 0x565e69 }),
        part(0x7bc4e8, (path) => addBowedPolygon(path, 0, 0, 6, 0, 1.05, 1.07), { outline: 0x4382a6 }),
        part(0xe6f7ff, (path) => addBowedPolygon(path, -0.08, 0, 6, 0, 0.46, 1.06), { outline: 0x599ec4, width: 0.78 }),
        part(0x4b8db8, (path) => {
            path.moveTo(0.78, -0.9);
            path.quadraticCurveTo(1.22, -0.62, 1.2, 0);
            path.quadraticCurveTo(1.22, 0.62, 0.78, 0.9);
            path.quadraticCurveTo(0.92, 0, 0.78, -0.9);
            path.closePath();
        }, { outline: 0x2c5d7d }),
    ] }),
    // Organic swamp ooze with wet base shadow crescent and glossy mud bubbles
    mudling: () => ({ reach: 1.14, parts: [
        part(0x7a5b3a, (path) => {
            for (let i = 0; i < 40; i++) {
                const a = i * Math.PI / 20, r = 1 + 0.09 * Math.sin(3 * a) + 0.05 * Math.sin(5 * a);
                if (i) path.lineTo(r * Math.cos(a), r * Math.sin(a));
                else path.moveTo(r, 0);
            }
            path.closePath();
        }, { outline: 0x4a3520 }),
        part(0x61462b, (path) => {
            path.arc(0.06, 0.08, 0.78, 0.1, 2.5);
            path.quadraticCurveTo(0.1, 0.35, 0.83, 0.16);
            path.closePath();
        }, { outline: "none" }),
        part(0xa38057, discs([-0.32, -0.34, 0.23], [0.28, -0.18, 0.15], [-0.16, 0.38, 0.12]), { outline: "none" }),
    ] }),
    // Plump poison mushroom cap with subtle rim shade and pale lavender spore spots
    sporecap: () => ({ reach: 1.08, parts: [
        part(0x9b57b8, (path) => addRosette(path, 8, 1.01, 0.94), { outline: 0x5f2e75 }),
        part(0x7f4199, (path) => {
            path.arc(0, 0, 0.86, 0.2, 2.35);
            path.quadraticCurveTo(0.18, 0.32, 0.84, 0.17);
            path.closePath();
        }, { outline: "none" }),
        part(0xebd2f7, discs([-0.34, -0.36, 0.23], [0.38, -0.14, 0.17], [0.02, 0.44, 0.23], [-0.54, 0.24, 0.12], [0.5, 0.46, 0.1]), { outline: "none" }),
    ] }),
    // The card of a drop that opens along the middle
    mimic: (action, color) => {
        const open = action === "bite" ? 0.34 : action === "hop" ? 0.26 : action === "hold" ? 0.03 : 0.12;
        return { reach: 1.25, parts: [
            part(0x33192d, box(-0.82, -open - 0.12, 1.64, 2 * open + 0.24, 0.08), { outline: "none" }),
            teeth(open + 0.02), ...lid(color, -1, open), ...lid(color, 1, open),
        ] };
    },
    // Chamfered Tesla pylon with 4 brass lugs, copper coil ring & luminous cyan core
    pylon: () => ({ reach: 1.16, parts: [
        part(0xc99636, (path) => {
            for (let i = 0; i < 4; i++) {
                const a = Math.PI / 4 + i * Math.PI / 2;
                discs([0.96 * Math.cos(a), 0.96 * Math.sin(a), 0.15])(path);
            }
        }, { outline: 0x785516, width: 0.75 }),
        part(0x69717d, (path) => addBowedPolygon(path, 0, 0, 8, Math.PI / 8, 1.04, 1.04), { outline: 0x3e444d }),
        part(0xe8a33d, discs([0, 0, 0.64]), { outline: 0x946118 }),
        part(0x5ed2ff, discs([0, 0, 0.3]), { outline: 0x2f82ab, width: 0.8 }),
        part(0xdff8ff, discs([-0.06, -0.06, 0.1]), { outline: "none" }),
    ] }),
    // Explosive factory drum with filled hazard glyph, spark crown & banded roll cylinder
    barrel: (action) => (action === "roll" ? { reach: 1.36, parts: [
        part(0xd9483b, box(-0.92, -1.2, 1.84, 2.4, 0.32), { outline: 0x8f2920 }),
        part(0xed6f62, box(-0.34, -1.12, 0.48, 2.24, 0.14), { outline: "none" }),
        part(0x8f98a3, (path) => {
            for (const y of [-0.86, -0.11, 0.64]) path.roundRect(-0.97, y, 1.94, 0.22, 0.06);
        }, { outline: 0x545c66, width: 0.72 }),
    ] } : action === "wobble" ? { reach: 1.36, parts: [
        part(0xffd34d, (path) => {
            for (const a of [0.5, 2.64, 3.64, 5.78]) {
                path.moveTo(1.22 * Math.cos(a - 0.24), 1.22 * Math.sin(a - 0.24));
                path.arc(0, 0, 1.32, a - 0.24, a + 0.24);
                path.arc(0, 0, 1.22, a + 0.24, a - 0.24, true);
                path.closePath();
            }
        }, { outline: "none" }),
        ...BUILDERS.barrel!("", 0).parts,
    ] } : { reach: action ? 1.5 : 1.06, parts: [
        ...(action ? [part(0xffb347, (path) => {
            for (let i = 0; i < 10; i++) {
                const a = i * Math.PI / 5;
                addCapsule(path, 1.16 * Math.cos(a), 1.16 * Math.sin(a), 1.46 * Math.cos(a), 1.46 * Math.sin(a), 0.055);
            }
        }, { outline: "none" })] : []),
        part(action ? 0xf2752e : 0xd9483b, discs([0, 0, 1]), { outline: action ? 0x9e4312 : 0x8f2920 }),
        part(action ? 0xffc14d : 0xeb6b5e, discs([0, 0, 0.73]), { outline: 0xa33327, width: 0.8 }),
        part(0xffd54a, (path) => addBowedPolygon(path, 0, 0.06, 3, -Math.PI / 2, 0.52, 1.05), { outline: 0x333333, width: 0.8 }),
        part(0x333333, (path) => {
            addCapsule(path, 0, -0.18, 0, 0.04, 0.052);
            discs([0, 0.19, 0.06])(path);
        }, { outline: "none" }),
    ] }),
    // Industrial U-magnet with recessed spine, brushed steel poles & storm lightning bolt
    magnet: (action) => ({ reach: action ? 1.4 : 1.12, around: action ? storm : pull, parts: [
        part(0xd9483b, (path) => {
            path.arc(-0.1, 0, 1, Math.PI / 2, -Math.PI / 2);
            path.lineTo(0.62, -1);
            path.lineTo(0.62, -0.42);
            path.lineTo(-0.1, -0.42);
            path.arc(-0.1, 0, 0.42, -Math.PI / 2, Math.PI / 2, true);
            path.lineTo(0.62, 0.42);
            path.lineTo(0.62, 1);
            path.closePath();
        }, { outline: 0x8f2920 }),
        part(0xf06d60, (path) => {
            path.moveTo(-0.1, -0.78);
            path.arc(-0.1, 0, 0.78, -Math.PI / 2, Math.PI / 2, true);
            path.arc(-0.1, 0, 0.64, Math.PI / 2, -Math.PI / 2);
            path.closePath();
        }, { outline: "none" }),
        part(0xeef2f6, both((path, side) => path.roundRect(0.54, side > 0 ? 0.42 : -1, 0.44, 0.58, 0.08)), { outline: 0x8e97a3 }),
        ...(action ? [part(0xffd54a, shape([[1.02, -0.72], [1.36, -0.3], [1.1, -0.22], [1.4, 0.34], [1.02, 0.72], [1.14, 0.26], [0.94, 0.14], [1.16, -0.3]]), { outline: 0xa8761a, width: 0.72 })] : []),
    ] }),
    // 4-legged medical welding bot with filled dark struts & rounded green cross
    repairer: () => ({ reach: 1.32, parts: [
        part(CHARCOAL, (path) => {
            for (const a of [0.7, 2.35, 3.93, 5.58]) addCapsule(path, 0.54 * Math.cos(a), 0.54 * Math.sin(a), 1.14 * Math.cos(a), 1.14 * Math.sin(a), 0.085);
        }, { outline: CHARCOAL_RIM, width: 0.7 }),
        part(0x5f6773, discs(...[0.7, 2.35, 3.93, 5.58].map((a) => [1.14 * Math.cos(a), 1.14 * Math.sin(a), 0.17] as const)), { outline: CHARCOAL_RIM, width: 0.75 }),
        part(0xf3f5f8, discs([0, 0, 0.88]), { outline: 0x9ba3ad }),
        part(0xe1e6ed, discs([0, 0, 0.68]), { outline: "none" }),
        part(0x39bf5a, (path) => {
            path.roundRect(-0.15, -0.48, 0.3, 0.96, 0.08);
            path.roundRect(-0.48, -0.15, 0.96, 0.3, 0.08);
        }, { outline: "none" }),
    ] }),
    // Helical bronze drill with filled spiral flutes & heavy steel drive collar
    burrower: (action) => (action === "dig" || action === "burst" ? { reach: 1.1, around: mound(action === "burst"), parts: [] } : {
        reach: 1.32, ...(action ? { around: mound(false) } : {}), parts: [
            part(0xcc8d49, (path) => {
                path.moveTo(-0.74, -0.82);
                path.lineTo(0.12, -0.82);
                path.quadraticCurveTo(0.76, -0.52, 1.32, 0);
                path.quadraticCurveTo(0.76, 0.52, 0.12, 0.82);
                path.lineTo(-0.74, 0.82);
                path.closePath();
            }, { outline: 0x805120 }),
            part(0x945e28, (path) => {
                for (const [x0, y0, x1, y1] of [[-0.22, -0.68, 0.02, 0.68], [0.22, -0.58, 0.44, 0.52], [0.64, -0.34, 0.82, 0.28]] as const) {
                    addCapsule(path, x0, y0, x1, y1, 0.062);
                }
            }, { outline: "none" }),
            part(0x69717d, box(-1.04, -0.74, 0.44, 1.48, 0.16), { outline: 0x3e444d }),
        ],
    }),
    // Sewer Blood Leech (true top-down dorsal anatomy): rasping mandibles & suction rims peeking from under front/rear hood, plump segmented body, bowed dorsal annuli & paramedian spots
    sucker: (action) => {
        const leap = action === "leap";
        const rearX = leap ? -0.82 : -1.12;
        const frontX = leap ? 0.86 : 0.96;
        const halfW = leap ? 0.78 : 0.65;
        const rim = 0x691d38;
        return { reach: 1.35, parts: [
            part(0x822647, discs([rearX - 0.08, 0, 0.26]), { outline: rim, width: 0.82 }),
            part(CHARCOAL, both((path, side) => {
                const flare = leap ? 0.3 : 0.22;
                path.moveTo(frontX - 0.08, side * 0.14);
                path.quadraticCurveTo(frontX + 0.18, side * (flare + 0.08), frontX + 0.28, side * (flare * 0.45));
                path.quadraticCurveTo(frontX + 0.12, side * 0.12, frontX - 0.08, side * 0.05);
                path.closePath();
            }), { outline: CHARCOAL_RIM, width: 0.72 }),
            part(0xe88ca9, oval(frontX + 0.04, 0, 0.22, 0.28), { outline: rim, width: 0.82 }),
            part(0xa83b62, (path) => {
                path.moveTo(frontX, 0);
                path.bezierCurveTo(frontX, halfW * 0.62, 0.18, halfW + 0.12, -0.34, halfW);
                path.quadraticCurveTo(rearX - 0.06, halfW * 0.7, rearX, 0);
                path.quadraticCurveTo(rearX - 0.06, -halfW * 0.7, -0.34, -halfW);
                path.bezierCurveTo(0.18, -halfW - 0.12, frontX, -halfW * 0.62, frontX, 0);
                path.closePath();
            }, { outline: rim }),
            part(rim, (path) => {
                const segs = leap
                    ? [[-0.44, 0.38], [-0.1, 0.48], [0.26, 0.38]] as const
                    : [[-0.72, 0.32], [-0.36, 0.44], [0.0, 0.45], [0.36, 0.34]] as const;
                for (const [x, h] of segs) {
                    path.moveTo(x, -h);
                    path.quadraticCurveTo(x - 0.15, 0, x, h);
                    path.quadraticCurveTo(x - 0.03, 0, x, -h);
                    path.closePath();
                }
                for (const [sx, sy, sr] of (leap
                    ? [[-0.28, 0.52, 0.082], [0.08, 0.54, 0.09], [0.44, 0.38, 0.074]] as const
                    : [[-0.56, 0.42, 0.078], [-0.18, 0.51, 0.09], [0.18, 0.49, 0.088], [0.54, 0.34, 0.072]] as const)) {
                    discs([sx, -sy, sr], [sx, sy, sr])(path);
                }
            }, { outline: "none" }),
        ] };
    },
    // Timber siege catapult frame with iron studs, throwing arm & faceted boulder
    catapult: (action) => {
        const bowl = action === "empty" ? 0.86 : -0.72;
        return { reach: 1.25, parts: [
            part(0x8a5a33, both((path, side) => path.roundRect(-1.15, side * 0.74 - 0.16, 2.2, 0.32, 0.09)), { outline: 0x57361b }),
            part(0xa87340, (path) => {
                for (const x of [-0.98, 0.42]) path.roundRect(x, -0.74, 0.29, 1.48, 0.08);
            }, { outline: 0x57361b }),
            part(CHARCOAL, discs([-0.84, -0.74, 0.06], [-0.84, 0.74, 0.06], [0.56, -0.74, 0.06], [0.56, 0.74, 0.06]), { outline: "none" }),
            part(0xc48d54, box(Math.min(bowl, 0.5), -0.15, Math.abs(bowl - 0.5) + 0.12, 0.3, 0.1), { outline: 0x6b4322 }),
            part(0x8a5a33, discs([bowl, 0, 0.41]), { outline: 0x57361b }),
            ...(action === "empty" ? [part(0x633e20, discs([bowl, 0, 0.22]), { outline: "none" })] : [
                part(0x8c95a2, (path) => addPolygon(path, bowl, 0, 7, 0.2, 0.3), { outline: 0x545b66, width: 0.8 }),
                part(0xb5bec9, discs([bowl - 0.07, -0.07, 0.09]), { outline: "none" }),
            ]),
        ] };
    },
    stone: (action) => (action === "acidglob" ? zoneMobRound("acidglob")?.() : undefined) ?? { reach: 1.08, parts: [
        part(0x89929e, (path) => addPolygon(path, 0, 0, STONE.length, 0.4, (i) => STONE[i]), { outline: 0x545b66 }),
        part(0xaab4c2, shape([[-0.45, -0.6], [0.2, -0.72], [0.42, -0.2], [-0.2, 0.05], [-0.65, -0.15]]), { outline: "none" }),
    ] },
    // Five upright polychrome crystal prisms with three-tone facets
    cluster: () => ({ reach: 1.2, isUpright: true, parts: SHARDS.flatMap(([x, y, turn, size, color]) => {
        const at = (px: number, py: number): [number, number] => [x + size * (px * Math.cos(turn) - py * Math.sin(turn)), y + size * (px * Math.sin(turn) + py * Math.cos(turn))];
        return [
            part(color, shape([at(0, -1), at(0.37, -0.4), at(0.31, 0.52), at(-0.31, 0.52), at(-0.37, -0.4)])),
            part(0xffffff, shape([at(0, -0.82), at(0, 0.38), at(-0.19, 0.38), at(-0.22, -0.36)]), { outline: "none" }),
        ];
    }) }),
    // Bowed optical glass triangle whose core blazes white-crimson while sweeping its laser
    prism: (action) => ({ reach: 1.2, parts: [
        part(0xd0daf7, (path) => addBowedPolygon(path, 0, 0, 3, 0, 1.18, 1.05), { outline: 0x6974b8 }),
        part(0xeef2ff, shape([[0.92, 0], [-0.42, -0.66], [-0.24, 0]]), { outline: "none" }),
        part(action ? 0xffffff : 0x9aa6e0, (path) => addBowedPolygon(path, 0, 0, 3, 0, 0.55, 1.05), { outline: action ? 0xf14e54 : 0x6974b8, width: 0.75 }),
    ] }),
    // Three-tier living flame leaning back as it orbits
    ember: () => ({ reach: 1.25, parts: [
        part(0xeb6a24, (path) => {
            path.moveTo(0.96, -0.14);
            path.bezierCurveTo(0.8, -1.12, -0.24, -0.86, -0.54, -0.32);
            path.bezierCurveTo(-0.18, -0.38, -0.2, -0.04, -1.26, -0.04);
            path.bezierCurveTo(-0.56, 0.78, 0.8, 1.02, 0.96, 0.08);
            path.closePath();
        }, { outline: 0x9e380e }),
        part(0xffa338, (path) => {
            path.moveTo(0.76, -0.04);
            path.bezierCurveTo(0.62, -0.72, -0.04, -0.46, -0.48, -0.02);
            path.bezierCurveTo(0.02, 0.58, 0.66, 0.64, 0.76, -0.04);
            path.closePath();
        }, { outline: "none" }),
        part(0xffe570, (path) => {
            path.moveTo(0.58, 0);
            path.bezierCurveTo(0.46, -0.38, 0.08, -0.2, -0.14, 0.02);
            path.bezierCurveTo(0.14, 0.38, 0.5, 0.34, 0.58, 0);
            path.closePath();
        }, { outline: "none" }),
    ] }),
    // Rounded granite headstone with filled cross rune that glows spectral mint while raising the dead
    tombstone: (action) => ({ reach: 1.15, isUpright: true, parts: [
        part(0x43363c, (path) => path.ellipse(0, 0.86, 1.12, 0.3, 0, 0, 7), { outline: "none" }),
        part(0x9aa1ad, (path) => {
            path.moveTo(-0.74, 0.9);
            path.lineTo(-0.74, -0.32);
            path.arc(0, -0.32, 0.74, Math.PI, 0);
            path.lineTo(0.74, 0.9);
            path.closePath();
        }, { outline: action ? 0x3b9c7d : 0x575d69 }),
        part(0xb4bcc7, (path) => {
            path.moveTo(-0.56, 0.74);
            path.lineTo(-0.56, -0.3);
            path.arc(0, -0.3, 0.56, Math.PI, -0.5);
            path.lineTo(-0.28, 0.74);
            path.closePath();
        }, { outline: "none" }),
        part(action ? RISING : 0x5a606b, (path) => {
            path.roundRect(-0.09, -0.68, 0.18, 1.14, 0.07);
            path.roundRect(-0.38, -0.35, 0.76, 0.18, 0.07);
        }, { outline: "none" }),
    ] }),
};
const LOOKS: Partial<Record<Species, readonly string[]>> = {
    egg: ["crack"],
    rocketNest: ["open"],
    shieldBearer: ["lowered"],
    stone: ["acidglob"],
    icePillar: ["slab"],
    harvester: ["empty"],
    charger: ["charge"], sandWyrm: ["body", "tail"], frostCrystal: ["ice"], rogueTank: EXPEDITION.ruins.weapons,
    fallenTank: ["ac", "spike", "megaTrapper"], defender: ["exposed"], mirror: ["cracked", "broken", "focus"], wraith: ["charge", "spent"], shell: ["glass", ...Object.keys(ROUNDS)], mine: ["drift", "mega"], bolt: BOLTS, missile: Object.keys(ROCKETS),
    antlion: ["open", "snap"], mimic: ["bite", "hold", "hop"], barrel: ["fuse", "hiss", "wobble", "roll"], magnet: ["storm"], burrower: ["dive", "dig", "burst"], sucker: ["leap"],
    catapult: ["empty"], prism: ["left", "right", "beam"], tombstone: ["call"],
};
const RARE = 2;
type Look = MobBody & { readonly key: string };
const bodies = new Map<string, Look>();
let bodiesRev = -1;

/** `rarity` only matters for a Mimic, which has the colour of the drop it looks like, or a placeholder while `zones` loads. */
export function mobBody(kind: Species, action = "", rarity = RARE): Look {
    const rev = zoneMobsRevision();
    if (bodiesRev !== rev) {
        bodies.clear();
        bodiesRev = rev;
    }
    if (kind === "mimic" && action === "slit") action = "bite";
    const builder = BUILDERS[kind] ?? zoneMobBuilder(kind);
    const isPlaceholder = !builder || (kind === "icePillar" && (action === "slab" ? !zoneForgeSlab() : !zoneMobBuilder("icePillar")));
    const knownLook = LOOKS[kind]?.includes(action)
        || zoneMobLooks(kind)?.includes(action)
        || (kind === "shell" && Boolean(zoneMobRound(action)));
    const look = knownLook && !isPlaceholder ? action : "";
    const needsRarity = kind === "mimic" || isPlaceholder;
    const key = `${kind}:${look}${needsRarity ? rarity : ""}${isPlaceholder ? ":fb" : ""}`;
    let body = bodies.get(key);
    if (!body) {
        const color = parseInt(RARITIES[rarity].color.slice(1), 16);
        body = { key, ...(builder ? builder(look, color) : fallbackMobBody(color)) };
        if (kind === "shieldBearer" && look === "lowered") body = { ...body, parts: body.parts.slice(0,-3) };
        if (kind === "rocketNest" && look === "open") body = { ...body, parts: body.parts.slice(0,2) };
        bodies.set(key, body);
    }
    return body;
}

/** Burning ground: flat tongues that flicker, darker outside. */
function drawFire(ctx: CanvasRenderingContext2D, turn: number, now: number, colors: BodyColors): void {
    for (const [share, color, speed] of [[1, 0xd9602b, 0.006], [0.62, 0xffa53a, 0.009], [0.3, 0xffe08a, 0.013]] as const) {
        const path = new Path2D();
        addPolygon(path, 0, 0, 16, turn, (i) => share * (i % 2 ? 0.7 : 0.9 + 0.1 * Math.sin(now * speed + i * 2.4 + turn)));
        ctx.fillStyle = colors.fill(color);
        ctx.fill(path);
    }
}

/** Who is about to rise here, as a pale shape in a ring. The canvas is turned the way it fell. */
export function drawGrave(ctx: CanvasRenderingContext2D, kind: Species, border: number, now: number, { fill }: BodyColors): void {
    const alpha = ctx.globalAlpha, body = mobBody(kind);
    const ring = new Path2D(), pulse = 0.5 + 0.5 * Math.sin(now * 0.012);
    ring.arc(0, 0, 1.45, 0, 7);
    ctx.fillStyle = fill(0x1f3a33);
    ctx.globalAlpha = 0.55 * alpha;
    ctx.fill(ring);
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = fill(RISING);
    ctx.lineWidth = border * 1.1;
    ctx.setLineDash([0.42, 0.26]);
    ctx.lineDashOffset = -now * 0.0012;
    ctx.stroke(ring);
    ctx.setLineDash([]);
    ctx.globalAlpha = (0.45 + 0.35 * pulse) * alpha;
    ctx.fillStyle = fill(RISING);
    for (const part of body.parts) if (!part.isLine) ctx.fill(part.path);
    ctx.globalAlpha = alpha;
}

const PUDDLE_COLORS: Readonly<Record<string, readonly [number, number]>> = { mud: [0x6a5030, 0x86683f], oil: [0x2b2733, 0x5a5470], ice: [0xbfe6f7, 0xf2fbff] };
const ACID = "M-.55 -.24a.24 .18 0 1 0 .48 0a.24 .18 0 1 0 -.48 0M.1 .34a.26 .2 0 1 0 .52 0a.26 .2 0 1 0 -.52 0M.18 -.44a.15 .12 0 1 0 .3 0a.15 .12 0 1 0 -.3 0";
const PUDDLE = [1, 0.86, 0.97, 0.8, 0.94, 1, 0.84, 0.98, 0.88];
/** What mobs leave on the ground, for a radius (or half a side) of 1. `turn` tells one from the next. */
export function drawGroundPatch(ctx: CanvasRenderingContext2D, kind: string, border: number, isSolid: boolean, turn: number, now: number, colors: BodyColors, look = ""): void {
    if (kind === "fire") return drawFire(ctx, turn, now, colors);
    const path = new Path2D();
    if (look === "stubble") {
        for (let i = 0; i < 11; i++) {
            const a = turn + i * 2.4, r = 0.24 * Math.sqrt(i) + 0.06, x = r * Math.cos(a), y = r * Math.sin(a), lean = 0.09 * Math.cos(a * 3);
            path.moveTo(x - 0.05, y + 0.1);
            path.lineTo(x + lean, y - 0.13);
            path.moveTo(x + 0.06, y + 0.1);
            path.lineTo(x + 0.12 + lean, y - 0.08);
        }
        ctx.lineCap = "round";
        for (const [color, width] of [[0x7c5a1c, 0.1], [0xe8c65a, 0.05]] as const) {
            ctx.strokeStyle = colors.fill(color);
            ctx.lineWidth = width;
            ctx.stroke(path);
        }
        ctx.lineCap = "butt";
    } else if (look === "caltrops") {
        const tips = new Path2D(), dots = new Path2D();
        for (let i = 0; i < 9; i++) {
            const a = turn + i * 2.4, r = 0.28 * Math.sqrt(i) + 0.04, x = r * Math.cos(a), y = r * Math.sin(a), lean = i * 1.1;
            for (let k = 0; k < 3; k++) {
                tips.moveTo(x, y);
                tips.lineTo(x + 0.2 * Math.cos(lean + k * 2.094), y + 0.2 * Math.sin(lean + k * 2.094));
            }
            discs([x, y, 0.06])(dots);
        }
        ctx.lineCap = "round";
        for (const [color, width] of [[0x33383f, 0.13], [0xb7bec7, 0.06]] as const) {
            ctx.strokeStyle = colors.fill(color);
            ctx.lineWidth = width;
            ctx.stroke(tips);
        }
        ctx.lineCap = "butt";
        ctx.fillStyle = colors.fill(0xf14e54);
        ctx.fill(dots);
    } else if (kind === "mud") {
        const [edge, spots] = PUDDLE_COLORS[look] ?? PUDDLE_COLORS.mud;
        addLoop(path, PUDDLE.map((r, i) => ({ x: r * Math.cos(turn + i * 0.698), y: r * Math.sin(turn + i * 0.698) })));
        ctx.fillStyle = colors.fill(edge);
        ctx.fill(path);
        ctx.fillStyle = colors.fill(spots);
        ctx.fill(svgPath(MUD_SPOTS));
    } else if (look === "acid") {
        addLoop(path, PUDDLE.map((r, i) => ({ x: r * Math.cos(turn + i * 0.698), y: r * Math.sin(turn + i * 0.698) })));
        ctx.globalAlpha *= 0.85;
        ctx.fillStyle = colors.fill(0x9dbb1c);
        ctx.fill(path);
        ctx.fillStyle = colors.fill(0xc3e02f);
        ctx.fill(svgPath(ACID));
        const bubbles = new Path2D();
        for (let i = 0; i < 6; i++) {
            const a = turn + i * 2.4, r = 0.2 + 0.1 * i, way = (now * 0.0012 + i * 0.29) % 1;
            discs([r * Math.cos(a), r * Math.sin(a), 0.04 + 0.08 * way])(bubbles);
        }
        ctx.fillStyle = colors.fill(0xf1fa9c);
        ctx.fill(bubbles);
    } else if (kind === "cloud") {
        discs([0, 0, 0.86], ...Array.from({ length: 9 }, (_, i) => {
            const a = turn + i * 0.698 + 0.12 * Math.sin(now * 0.0012 + i), r = 0.22 + 0.04 * Math.sin(now * 0.002 + i * 2);
            return [(1 - r) * Math.cos(a), (1 - r) * Math.sin(a), r] as const;
        }))(path);
        ctx.globalAlpha *= 0.5;
        ctx.fillStyle = colors.fill(0xa4d63c);
        ctx.fill(path);
        ctx.globalAlpha *= 0.8;
        ctx.fillStyle = colors.fill(0x86bf2c);
        ctx.fill(svgPath(CLOUD_SPOTS));
    } else {
        path.roundRect(-1 + border / 2, -1 + border / 2, 2 - border, 2 - border, 0.12);
        ctx.fillStyle = colors.fill(0xbfe6f7);
        ctx.fill(path);
        ctx.lineWidth = border;
        ctx.strokeStyle = colors.fill(0x5fa6cc);
        if (!isSolid) {
            ctx.globalAlpha = 1;
            ctx.setLineDash([0.34, 0.25]);
        }
        ctx.stroke(path);
        ctx.setLineDash([]);
        if (isSolid) {
            ctx.fillStyle = colors.fill(0xe6f7ff);
            ctx.fill(svgPath(ICE_GLINT));
        }
    }
}

/** Draws a body with a radius of 1 around the origin. `border` is the usual width of an outline at that size. */
export function drawMobBody(ctx: CanvasRenderingContext2D, body: MobBody, border: number, colors: BodyColors): void {
    for (const { color, path, outline, width, isLine } of body.parts) {
        if (!isLine) {
            ctx.fillStyle = colors.fill(color);
            ctx.fill(path);
        }
        if (outline === "none") continue;
        const lw = border * width;
        if (!isLine && lw <= 0) continue;
        ctx.strokeStyle = isLine ? colors.fill(color) : colors.outline(color, outline);
        ctx.lineWidth = lw;
        ctx.stroke(path);
    }
}

/** Sparks that a Repairer throws at tanks; `reach` in radii of its body. */
export function weldSparks(now: number, reach: number): MobBody {
    const { half } = EXPEDITION.mobMoves.sparks;
    const spark = (first: number, size: number) => (path: Path2D): void => {
        for (let i = first; i < 24; i += 3) {
            const a = half * (2 * ((i * 0.618) % 1) - 1), way = (now * 0.0045 + i * 0.41) % 1, r = 1 + (reach - 1) * way, end = Math.min(reach, r + size);
            addLine(path, [[r * Math.cos(a), r * Math.sin(a)], [end * Math.cos(a), end * Math.sin(a)]]);
        }
    };
    return { reach, parts: [
        part(0xf08a24, spark(0, 0.7), { isLine: true, width: 1.5 }),
        part(0xffd34d, spark(1, 0.55), { isLine: true, width: 1.2 }),
        part(0xffffff, spark(2, 0.35), { isLine: true }),
    ] };
}

export interface SpriteBudgetOptions {
    readonly maxPixels?: number;
    readonly maxPoolPixels?: number;
    readonly maxPoolEntries?: number;
}

export interface MobSpriteOptions {
    readonly maxEntries?: number;
    readonly maxPixels?: number;
    readonly maxHalf?: number;
    /** Quantization steps per power of two for sprite radius (default 8 ≈ 9% step, always oversampled). */
    readonly sizeSteps?: number;
    /** Shared VRAM pixel budget and canvas reuse pool across multiple MobSprites caches. */
    readonly budget?: SpriteBudget;
}

interface FastSpriteSlot {
    key: string;
    sizeKey: number;
    paint: string;
    entry: SpriteEntry;
}

interface FastSpriteRef {
    readonly sub: Map<number, FastSpriteSlot>;
    readonly packed: number;
}

interface SpriteEntry {
    readonly canvas: CachedSurface;
    readonly pixels: number;
    readonly extent: number;
    lastFrame: number;
    useSeq: number;
    refs?: FastSpriteRef[];
}

function isMobileDevice(): boolean {
    if (typeof window === "undefined") return false;
    if (window.matchMedia?.("(pointer: coarse)").matches) return true;
    const sw = window.screen?.width ?? 1920;
    const sh = window.screen?.height ?? 1080;
    return Math.min(sw, sh) <= 600;
}

const DESKTOP_SPRITE_BUDGET_PIXELS = 16 * 1024 * 1024;
const MOBILE_SPRITE_BUDGET_PIXELS = 6 * 1024 * 1024;

/**
 * Shared pixel budget and canvas reuse pool for all sprite caches (`mobSprites` + `shotSprites`).
 * Total backing pixels across every attached cache and the reuse pool stay within one unified limit
 * (16M px desktop / 6M px mobile), while still protecting sprites drawn during the current frame.
 */
export class SpriteBudget {
    public readonly maxPixels: number;
    public readonly maxPoolPixels: number;
    public readonly maxPoolEntries: number;
    private readonly pool: HTMLCanvasElement[] = [];
    private readonly caches = new Set<MobSprites>();
    private _poolPixels = 0;
    private _activePixels = 0;
    private epoch = canvasEpoch();
    public useSeq = 0;

    public constructor(options?: SpriteBudgetOptions) {
        const mobile = isMobileDevice();
        this.maxPixels = options?.maxPixels ?? (mobile ? MOBILE_SPRITE_BUDGET_PIXELS : DESKTOP_SPRITE_BUDGET_PIXELS);
        const defaultPool = Math.min(Math.floor(this.maxPixels * 0.25), mobile ? 1_536 * 1024 : 4 * 1024 * 1024);
        this.maxPoolPixels = Math.min(this.maxPixels, options?.maxPoolPixels ?? defaultPool);
        this.maxPoolEntries = options?.maxPoolEntries ?? 48;
    }

    public get activePixels(): number {
        return this._activePixels;
    }

    public get poolPixels(): number {
        return this._poolPixels;
    }

    public get totalPixels(): number {
        return this._activePixels + this._poolPixels;
    }

    public get poolSize(): number {
        return this.pool.length;
    }

    public attach(cache: MobSprites): void {
        this.caches.add(cache);
    }

    public adjustActivePixels(delta: number): void {
        this._activePixels = Math.max(0, this._activePixels + delta);
    }

    public syncEpoch(): void {
        const cur = canvasEpoch();
        if (this.epoch === cur) return;
        this.epoch = cur;
        this.discardPool();
        for (const cache of this.caches) cache.discardAll();
    }

    public discardPool(): void {
        for (const canvas of this.pool) releaseCanvasBacking(canvas);
        this.pool.length = 0;
        this._poolPixels = 0;
    }

    public acquireCanvas(side: number): { canvas: HTMLCanvasElement; recycled: boolean } {
        for (let i = this.pool.length - 1; i >= 0; i--) {
            if (this.pool[i].width === side) {
                const canvas = this.pool[i];
                this.pool.splice(i, 1);
                this._poolPixels -= side * side;
                const ctx = canvas.getContext("2d");
                if (ctx) {
                    ctx.setTransform(1, 0, 0, 1, 0, 0);
                    ctx.clearRect(0, 0, side, side);
                }
                return { canvas, recycled: true };
            }
        }
        const reused = this.pool.pop();
        if (reused) {
            this._poolPixels -= reused.width * reused.height;
            reused.width = reused.height = side;
            return { canvas: reused, recycled: true };
        }
        return { canvas: createTrackedCanvas(side, side), recycled: false };
    }

    public releaseCanvas(canvas: CachedSurface, allowPool = true): void {
        if ("close" in canvas && typeof canvas.close === "function") {
            releaseSurface(canvas);
            return;
        }
        const htmlCanvas = canvas as HTMLCanvasElement;
        const px = htmlCanvas.width * htmlCanvas.height;
        if (
            allowPool &&
            px > 0 &&
            this.pool.length < this.maxPoolEntries &&
            this._poolPixels + px <= this.maxPoolPixels &&
            this._activePixels + this._poolPixels + px <= this.maxPixels
        ) {
            this.pool.push(htmlCanvas);
            this._poolPixels += px;
        } else {
            releaseCanvasBacking(htmlCanvas);
        }
    }

    public trimToBudget(protect?: SpriteEntry): void {
        // Free idle pooled canvases first before touching any live cached sprite.
        while (this.totalPixels > this.maxPixels && this.pool.length > 0) {
            const canvas = this.pool.shift()!;
            this._poolPixels -= canvas.width * canvas.height;
            releaseCanvasBacking(canvas);
        }
        while (this.totalPixels > this.maxPixels) {
            let bestCache: MobSprites | null = null;
            let bestKey = "";
            let bestEntry: SpriteEntry | null = null;
            for (const cache of this.caches) {
                const candidate = cache.oldestEvictable(protect);
                if (candidate && (!bestEntry || candidate.entry.useSeq < bestEntry.useSeq)) {
                    bestCache = cache;
                    bestKey = candidate.key;
                    bestEntry = candidate.entry;
                }
            }
            if (!bestCache || !bestEntry) break;
            bestCache.evictEntry(bestKey, bestEntry, false);
        }
    }
}

/** Rasterise the parts together, so turning, fading and flashing a mob costs at most two blits. Ground effects stay live. */
export class MobSprites {
    private readonly images = new Map<string, SpriteEntry>();
    private readonly fastByBody = new Map<string, Map<number, FastSpriteSlot>>();
    private lastBodyKey = "";
    private lastFastSub?: Map<number, FastSpriteSlot>;
    private hitTint?: SpriteEntry;
    private readonly budget: SpriteBudget;
    private pixels = 0;
    private artRev = -1;
    private frame = 0;
    private syncedFrame = -1;
    private readonly mobile: boolean;
    private maxEntries: number;
    private readonly maxHalf: number;
    private readonly sizeSteps: number;

    /** Number of new sprites rasterized during the current frame (reset on `beginFrame`). */
    public createdThisFrame = 0;
    /** Total canvases reused from the pool (for diagnostics & tests). */
    public recycledCount = 0;

    public constructor(options?: MobSpriteOptions) {
        this.mobile = isMobileDevice();
        this.maxEntries = options?.maxEntries ?? (this.mobile ? 256 : 512);
        this.maxHalf = options?.maxHalf ?? (this.mobile ? 384 : 512);
        this.sizeSteps = options?.sizeSteps ?? 8;
        this.budget = options?.budget ?? new SpriteBudget(options?.maxPixels !== undefined ? { maxPixels: options.maxPixels } : undefined);
        this.budget.attach(this);
    }

    public get size(): number {
        return this.images.size;
    }

    public get pixelCount(): number {
        return this.pixels;
    }

    /** Advance the LRU frame counter and sync with the shared canvas recovery epoch. */
    public beginFrame(_canvasPixels = 0): void {
        this.budget.syncEpoch();
        const rev = zoneMobsRevision();
        if (this.artRev !== rev) {
            this.clear();
            this.artRev = rev;
        }
        this.frame++;
        this.syncedFrame = this.frame;
        this.createdThisFrame = 0;
    }

    public clear(): void {
        for (const entry of this.images.values()) {
            this.budget.adjustActivePixels(-entry.pixels);
            this.budget.releaseCanvas(entry.canvas, true);
        }
        this.images.clear();
        this.fastByBody.clear();
        this.lastBodyKey = "";
        this.lastFastSub = undefined;
        this.hitTint = undefined;
        this.pixels = 0;
    }

    /** Discards every sprite without returning lost canvases to the reuse pool. */
    public discardAll(): void {
        for (const entry of this.images.values()) {
            this.budget.adjustActivePixels(-entry.pixels);
            releaseSurface(entry.canvas);
        }
        this.images.clear();
        this.fastByBody.clear();
        this.lastBodyKey = "";
        this.lastFastSub = undefined;
        this.hitTint = undefined;
        this.pixels = 0;
    }

    private touch(key: string, entry: SpriteEntry): void {
        if (entry.lastFrame !== this.frame) {
            entry.useSeq = ++this.budget.useSeq;
            entry.lastFrame = this.frame;
            this.images.delete(key);
            this.images.set(key, entry);
        }
    }

    private acquireCanvas(side: number): HTMLCanvasElement {
        const { canvas, recycled } = this.budget.acquireCanvas(side);
        if (recycled) this.recycledCount++;
        return canvas;
    }

    /** Returns the oldest entry eligible for eviction (never protects or current-frame sprites). */
    public oldestEvictable(protect?: SpriteEntry): { key: string; entry: SpriteEntry } | null {
        for (const [key, entry] of this.images) {
            if (entry === protect) continue;
            // Entries are ordered oldest-first and current-frame hits are moved to the tail,
            // so stopping at the first current-frame entry guarantees on-screen sprites never evict each other.
            if (this.frame > 0 && entry.lastFrame === this.frame) break;
            return { key, entry };
        }
        return null;
    }

    public evictEntry(key: string, entry: SpriteEntry, allowPool: boolean): void {
        if (entry.refs) {
            for (let i = 0; i < entry.refs.length; i++) {
                const ref = entry.refs[i];
                if (ref.sub.get(ref.packed)?.entry === entry) {
                    ref.sub.delete(ref.packed);
                }
            }
            entry.refs.length = 0;
        }
        this.images.delete(key);
        this.pixels -= entry.pixels;
        this.budget.adjustActivePixels(-entry.pixels);
        this.budget.releaseCanvas(entry.canvas, allowPool);
    }

    private insert(key: string, canvas: CachedSurface, extent: number, protect?: SpriteEntry): SpriteEntry {
        const pixels = canvas.width * canvas.height;
        const entry: SpriteEntry = { canvas, pixels, extent, lastFrame: this.frame, useSeq: ++this.budget.useSeq };
        this.images.set(key, entry);
        this.pixels += pixels;
        this.budget.adjustActivePixels(pixels);
        this.createdThisFrame++;
        this.evict(protect);
        return entry;
    }

    private evict(protect?: SpriteEntry): void {
        while (this.images.size > this.maxEntries) {
            const candidate = this.oldestEvictable(protect);
            if (!candidate) break;
            this.evictEntry(candidate.key, candidate.entry, true);
        }
        this.budget.trimToBudget(protect);
    }

    private getEntry(
        body: Look,
        size: number,
        border: number,
        paint: string,
        colors: BodyColors,
        damage: number
    ): SpriteEntry {
        if (this.syncedFrame !== this.frame) {
            this.budget.syncEpoch();
            const rev = zoneMobsRevision();
            if (this.artRev !== rev) {
                this.clear();
                this.artRev = rev;
            }
            this.syncedFrame = this.frame;
        }
        const clampedSize = size > 1 ? size : 1;
        const sizeBucket = clampedSize <= 1 ? 0 : Math.ceil(Math.log2(clampedSize) * this.sizeSteps);
        const borderBucket = border <= 0 ? 0 : Math.round(Math.log2(border) * 10);

        const canPack = sizeBucket >= 0 && sizeBucket < 4096 && borderBucket >= -256 && borderBucket < 256;
        const packed = canPack ? (sizeBucket << 10) | ((borderBucket + 256) & 0x3ff) : -1;
        let fastSub: Map<number, FastSpriteSlot> | undefined;
        if (canPack) {
            if (this.lastBodyKey === body.key) {
                fastSub = this.lastFastSub;
            } else {
                fastSub = this.fastByBody.get(body.key);
                if (fastSub) {
                    this.lastBodyKey = body.key;
                    this.lastFastSub = fastSub;
                }
            }
        }

        let base: SpriteEntry | undefined;
        let sizeKey = sizeBucket;
        if (fastSub) {
            const slot = fastSub.get(packed);
            if (slot && slot.paint === paint) {
                this.touch(slot.key, slot.entry);
                if (damage <= 0.004) {
                    this.hitTint = undefined;
                    return slot.entry;
                }
                base = slot.entry;
                sizeKey = slot.sizeKey;
            }
        }

        if (!base) {
            const bucketRadius = sizeBucket <= 0 ? 1 : Math.max(1, Math.ceil(2 ** (sizeBucket / this.sizeSteps)));
            const qBorder = border <= 0 ? 0 : 2 ** (borderBucket / 10);

            // Allow for square corners, the longest outlines and antialiasing.
            const reach = Math.max(1.6, body.reach) + qBorder;
            const rawHalf = Math.ceil(bucketRadius * reach + 1);
            const capped = rawHalf > this.maxHalf;
            const half = capped ? this.maxHalf : rawHalf;
            const rasterRadius = capped ? (this.maxHalf - 1) / reach : bucketRadius;
            sizeKey = capped ? -this.maxHalf : sizeBucket;
            const extent = half / rasterRadius;

            const baseKey = `${body.key}:${sizeKey}:${borderBucket}:${paint}`;
            base = this.images.get(baseKey);
            if (base) {
                this.touch(baseKey, base);
            } else {
                const side = half * 2;
                const canvas = bakeSurface(side, side, true, (brush) => {
                    brush.setTransform(rasterRadius, 0, 0, rasterRadius, half, half);
                    brush.lineJoin = brush.lineCap = "round";
                    drawMobBody(brush, body, qBorder, colors);
                });
                base = this.insert(baseKey, canvas, extent);
            }
            if (canPack) {
                if (!fastSub) {
                    fastSub = new Map<number, FastSpriteSlot>();
                    this.fastByBody.set(body.key, fastSub);
                    this.lastBodyKey = body.key;
                    this.lastFastSub = fastSub;
                }
                const prev = fastSub.get(packed);
                if (prev) {
                    const changed = prev.entry !== base;
                    prev.key = baseKey;
                    prev.sizeKey = sizeKey;
                    prev.paint = paint;
                    prev.entry = base;
                    if (changed) (base.refs ??= []).push({ sub: fastSub, packed });
                } else {
                    fastSub.set(packed, { key: baseKey, sizeKey, paint, entry: base });
                    (base.refs ??= []).push({ sub: fastSub, packed });
                }
            }
        }

        if (damage <= 0.004) {
            this.hitTint = undefined;
            return base;
        }

        // Exact f200 damage flash overlay: red (#ff0000) for f <= 0.9, white (#ffffff) for f > 0.9.
        const white = damage > 0.9;
        const silKey = `~${white ? "w" : "r"}:${body.key}:${sizeKey}:${borderBucket}`;
        let tint = this.images.get(silKey);
        if (tint) {
            this.touch(silKey, tint);
        } else {
            const side = base.canvas.width;
            const canvas = bakeSurface(side, side, true, (brush) => {
                brush.setTransform(1, 0, 0, 1, 0, 0);
                brush.globalCompositeOperation = "source-over";
                brush.drawImage(base.canvas, 0, 0);
                brush.globalCompositeOperation = "source-in";
                brush.fillStyle = white ? "#ffffff" : "#ff0000";
                brush.fillRect(0, 0, side, side);
                brush.globalCompositeOperation = "source-over";
            });
            tint = this.insert(silKey, canvas, base.extent, base);
        }
        this.hitTint = tint;
        return base;
    }

    /** The destination already has the body's position, orientation, opacity and scale (one unit per radius). */
    public draw(ctx: CanvasRenderingContext2D, body: Look, size: number, border: number, paint: string, colors: BodyColors, damage = 0): void {
        if (!body.parts.length) return;
        const base = this.getEntry(body, size, border, paint, colors, damage);
        const tint = this.hitTint;
        const { extent } = base;
        if (!tint) {
            ctx.drawImage(base.canvas, -extent, -extent, extent * 2, extent * 2);
            return;
        }
        // Solve two-pass source-over weights so (1 - A)*B + A*(1 - f)*M + A*f*T holds even for A < 1:
        // tintAlpha = A * f, baseAlpha = A * (1 - f) / (1 - A * f).
        const alpha = ctx.globalAlpha ?? 1;
        if (alpha <= 0.004) return;
        const tintAlpha = alpha * damage;
        const baseAlpha = tintAlpha >= 0.999 ? 0 : (alpha * (1 - damage)) / (1 - tintAlpha);
        if (baseAlpha > 0.004) {
            if (baseAlpha !== alpha) ctx.globalAlpha = baseAlpha;
            ctx.drawImage(base.canvas, -extent, -extent, extent * 2, extent * 2);
        }
        ctx.globalAlpha = tintAlpha;
        ctx.drawImage(tint.canvas, -extent, -extent, extent * 2, extent * 2);
        if (ctx.globalAlpha !== alpha) ctx.globalAlpha = alpha;
    }

    /** Draw an axis-aligned circular sprite directly in device pixels without changing the canvas transform. */
    public drawAligned(
        ctx: CanvasRenderingContext2D,
        body: Look,
        cx: number,
        cy: number,
        size: number,
        border: number,
        paint: string,
        colors: BodyColors,
        damage = 0
    ): void {
        if (!body.parts.length) return;
        const base = this.getEntry(body, size, border, paint, colors, damage);
        const tint = this.hitTint;
        const r = base.extent * size;
        const x = cx - r;
        const y = cy - r;
        const d = r * 2;
        if (!tint) {
            ctx.drawImage(base.canvas, x, y, d, d);
            return;
        }
        const alpha = ctx.globalAlpha ?? 1;
        if (alpha <= 0.004) return;
        const tintAlpha = alpha * damage;
        const baseAlpha = tintAlpha >= 0.999 ? 0 : (alpha * (1 - damage)) / (1 - tintAlpha);
        if (baseAlpha > 0.004) {
            if (baseAlpha !== alpha) ctx.globalAlpha = baseAlpha;
            ctx.drawImage(base.canvas, x, y, d, d);
        }
        ctx.globalAlpha = tintAlpha;
        ctx.drawImage(tint.canvas, x, y, d, d);
        if (ctx.globalAlpha !== alpha) ctx.globalAlpha = alpha;
    }
}
