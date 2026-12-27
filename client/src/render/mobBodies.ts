import { RARITIES } from "../../../shared/src";
import { EXPEDITION, mobAuraRadius, type Species } from "../../../shared/src/catalog/expedition";
import { canvasEpoch, createTrackedCanvas, releaseCanvasBacking } from "./canvasGuard";
import { PIT_SHOTS } from "./pitGear";
import { ROCKETS, ROUNDS } from "./mobRounds";
import { SUPER_LOOKS } from "./superLooks";
import { addLine, addLobes, addLoop, addPolygon, circle } from "./groundShapes";
import { both, box, discs, part, shape, type BodyColors, type BodyPart, type MobBody, type Surroundings } from "./mobParts";
import { zoneForgeSlab, zoneMobBuilder, zoneMobLooks, zoneMobRound, zoneMobsRevision } from "./zoneMobs";

export type { BodyColors, MobBody };

const wheels = (xs: readonly number[], width: number, y: number): BodyPart =>
    part(0x4a4f57, both((path, side) => xs.forEach((x) => path.roundRect(x, side * y - 0.15, width, 0.3, 0.08))));

/** Lighter than the grove it grows in. */
export const LEAF = 0x8ad468;
const STONE = [1, 0.93, 1.04, 0.9, 1.02, 0.95, 1, 0.9, 1.05];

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
        ctx.fill(new Path2D("M-.55 -.3a.2 .16 0 1 0 .4 0a.2 .16 0 1 0 -.4 0M.18 .38a.17 .13 0 1 0 .34 0a.17 .13 0 1 0 -.34 0"));
        ctx.lineWidth = bursts ? 0.13 : 0.08;
        ctx.stroke(new Path2D(bursts ? "M-.72 .1L-.3 -.08L-.05 .2L.3 -.05L.75 .12M-.05 .2L-.16 .68M.3 -.05L.2 -.62" : "M-.35 .02L-.05 .14L.2 -.08"));
        ctx.restore();
    },
});

/** One half of a Mimic, as it opens along the middle. */
const lid = (color: number, side: 1 | -1, open: number): BodyPart[] => [
    part(color, box(-0.88, side > 0 ? open : -0.88 - open, 1.76, 0.88, 0.16)),
    part(0x999999, box(-0.44, side * (0.44 + open) - 0.16, 0.88, 0.32)),
];
const teeth = (open: number): BodyPart => part(0xffffff, both((path, side) => {
    for (let i = 0; i < 5; i++) shape([[-0.82 + i * 0.33, side * open], [-0.65 + i * 0.33, side * Math.max(0.02, open - 0.27)], [-0.48 + i * 0.33, side * open]])(path);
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
    // A round bush
    thicket: () => ({ reach: 1.08, parts: [part(0x2f7948, (path) => addLobes(path, circle(0, 0, 0.95), 0.37))] }),
    marble: () => ({ reach: 1.08, parts: [part(0x85d6de, (path) => addPolygon(path, 0, 0, 8, Math.PI / 8, 1.04))] }),
    // A red tractor behind a wide bar of blades
    harvester: (action) => ({ reach: 1.22, parts: [
        wheels([-0.95, -0.22], 0.52, 0.7),
        part(0xe0563f, box(-1.08, -0.62, 1.5, 1.24, 0.16)),
        part(0xffe08a, box(-0.78, -0.34, 0.6, 0.68, 0.08)),
        ...(action === "empty" ? [] : [part(0xdfe3e8, (path) => {
            for (let i = 0; i < 5; i++) shape([[0.7, -1.05 + i * 0.42], [1.13, -0.84 + i * 0.42], [0.7, -0.63 + i * 0.42]])(path);
        }, { outline: 0x8b9098, width: 0.8 }),
        part(0xb7bcc4, box(0.38, -1.12, 0.4, 2.24, 0.06))]),
    ] }),
    // A thorny plant with a pink heart
    snarevine: () => ({ reach: 1.18, parts: [
        part(LEAF, (path) => {
            for (let i = 0; i < 6; i++) {
                const a = i * Math.PI / 3, at = (d: number, off: number): [number, number] => [d * Math.cos(a + off), d * Math.sin(a + off)];
                shape([at(1.12, 0), at(0.78, 0.46), at(0.78, -0.46)])(path);
            }
        }, { outline: 0x215b34 }),
        part(0x2f7948, (path) => addPolygon(path, 0, 0, 32, 0, 0.72), { outline: 0x215b34 }),
        part(0xe0588f, (path) => addPolygon(path, 0, 0, 5, 0.3, 0.38)),
    ] }),
    // A wooden boat with three guns on either side
    gunboat: () => ({ reach: 1.3, parts: [
        part(0x999999, both((path, side) => {
            for (const x of [-0.55, 0, 0.55]) path.rect(x - 0.13, side > 0 ? 0.3 : -0.9, 0.26, 0.6);
        })),
        part(0xa5683a, (path) => {
            path.moveTo(-1.15, -0.36);
            path.quadraticCurveTo(0, -0.88, 1.28, 0);
            path.quadraticCurveTo(0, 0.88, -1.15, 0.36);
            path.closePath();
        }),
        part(0xd39a5e, box(-0.86, -0.22, 1.18, 0.44, 0.1), { width: 0.8 }),
        part(0xf4f4f4, (path) => path.arc(0.62, 0, 0.15, 0, 7), { width: 0.8 }),
    ] }),
    boulder: () => ({ reach: 1.1, parts: [
        part(0x8d95a0, (path) => addPolygon(path, 0, 0, STONE.length, 0.2, (i) => STONE[i]), { outline: 0x5f6670 }),
        part(0xa7afb9, shape([[-0.45, -0.62], [0.22, -0.74], [0.5, -0.22], [-0.18, 0.02], [-0.7, -0.16]]), { outline: "none" }),
        part(0x5f6670, (path) => {
            addLine(path, [[0.12, 0.2], [0.36, 0.44], [0.24, 0.74]]);
            addLine(path, [[-0.62, 0.3], [-0.3, 0.52]]);
        }, { isLine: true, width: 0.9 }),
    ] }),
    // A yellow truck with a crate on its bed
    courier: () => ({ reach: 1.2, parts: [
        wheels([-0.86, 0.36], 0.5, 0.68),
        part(0xf2b632, box(-1.12, -0.62, 2.18, 1.24, 0.18)),
        part(0xb57a42, box(-0.96, -0.46, 1.16, 0.92, 0.05), { outline: 0x87592e }),
        part(0x87592e, (path) => {
            addLine(path, [[-0.92, -0.42], [0.16, 0.42]]);
            addLine(path, [[-0.92, 0.42], [0.16, -0.42]]);
        }, { isLine: true }),
        part(0xcfeaf5, shape([[0.46, -0.42], [0.86, -0.3], [0.86, 0.3], [0.46, 0.42]])),
    ] }),
    // The small eye that everything turns around
    sandstorm: () => ({ reach: 1.08, around: whirl, parts: [part(0x7d6030, (path) => addPolygon(path, 0, 0, 9, 0, (i) => (i % 2 ? 0.94 : 1.04)))] }),
    // Buried, only the tips of its shut jaws show
    antlion: (action) => ({ reach: action ? 2.4 : 1.25, around: funnel, parts: !action ? [
        part(0x6f5530, (path) => path.ellipse(0.1, 0, 0.72, 0.5, 0, 0, 7), { outline: "none" }),
        part(JAW, both((path, side) => {
            path.moveTo(0.1, side * 0.3);
            path.quadraticCurveTo(0.75, side * 0.42, 1.25, side * 0.03);
            path.lineTo(0.35, side * 0.05);
            path.closePath();
        }), { outline: 0x46301b, width: 0.8 }),
    ] : [
        jaws(action === "snap" ? 1.25 : 0.8),
        part(JAW, discs([-0.12, 0, 0.88]), { outline: 0x46301b }),
        part(0x9a6f45, discs([-0.3, -0.3, 0.17], [-0.3, 0.3, 0.17]), { outline: "none" }),
    ] }),
    snowball: () => ({ reach: 1.08, parts: [
        part(0xffffff, discs([0, 0, 1]), { outline: 0x86a9bd }),
        part(0xd5e6ef, discs([-0.36, -0.38, 0.25], [0.32, 0.34, 0.31], [0.28, -0.5, 0.15], [-0.45, 0.42, 0.17]), { outline: "none" }),
    ] }),
    // A blue hexagon behind the plate with which it sets its ice, and a barrel through it
    icewright: () => ({ reach: 1.5, parts: [
        part(0x999999, box(0.4, -0.26, 1.08, 0.52)),
        part(0x7fc4e8, (path) => addPolygon(path, 0, 0, 6, 0, 1.06)),
        part(0xe6f7ff, (path) => addPolygon(path, -0.08, 0, 6, 0, 0.42), { outline: 0x5fa6cc, width: 0.8 }),
        part(0x4f8fb8, shape([[0.8, -0.88], [1.18, -0.58], [1.18, 0.58], [0.8, 0.88]])),
    ] }),
    mudling: () => ({ reach: 1.14, parts: [
        part(0x7a5b3a, (path) => {
            for (let i = 0; i < 40; i++) {
                const a = i * Math.PI / 20, r = 1 + 0.09 * Math.sin(3 * a) + 0.05 * Math.sin(5 * a);
                if (i) path.lineTo(r * Math.cos(a), r * Math.sin(a));
                else path.moveTo(r, 0);
            }
            path.closePath();
        }, { outline: 0x4a3520 }),
        part(0x9b7850, discs([-0.33, -0.34, 0.23], [0.3, 0.28, 0.17], [-0.18, 0.46, 0.11]), { outline: "none" }),
    ] }),
    sporecap: () => ({ reach: 1.08, parts: [
        part(0x9b59b6, discs([0, 0, 1])),
        part(0xe6c9f2, discs([-0.35, -0.38, 0.24], [0.38, -0.15, 0.18], [0.02, 0.45, 0.25], [-0.56, 0.25, 0.13], [0.53, 0.5, 0.11]), { outline: "none" }),
    ] }),
    // The card of a drop that opens along the middle
    mimic: (action, color) => {
        const open = action === "bite" ? 0.34 : action === "hop" ? 0.26 : action === "hold" ? 0.03 : 0.12;
        return { reach: 1.25, parts: [
            part(0x3a1f33, box(-0.8, -open - 0.1, 1.6, 2 * open + 0.2, 0.05), { outline: "none" }),
            teeth(open + 0.02), ...lid(color, -1, open), ...lid(color, 1, open),
        ] };
    },
    pylon: () => ({ reach: 1.1, parts: [
        part(0x6b727c, (path) => addPolygon(path, 0, 0, 8, Math.PI / 8, 1.06)),
        part(0xe8a33d, discs([0, 0, 0.64])),
        part(0x6ad1ff, discs([0, 0, 0.27]), { outline: 0x3a96c4, width: 0.8 }),
    ] }),
    // From above, with a warning on its lid; the sparks around it say that it is about to go off
    barrel: (action) => (action === "roll" ? { reach: 1.36, parts: [
        // On its side
        part(0xd9483b, box(-0.92, -1.2, 1.84, 2.4, 0.3)),
        part(0xe8695c, box(-0.34, -1.12, 0.5, 2.24, 0.1), { outline: "none" }),
        part(0x8f98a3, (path) => { for (const y of [-0.86, -0.11, 0.64]) path.rect(-0.96, y, 1.92, 0.22); }, { outline: 0x59616c, width: 0.7 }),
    ] } : action === "wobble" ? { reach: 1.36, parts: [
        part(0xffd34d, (path) => {
            for (const a of [0.5, 2.64, 3.64, 5.78]) {
                path.moveTo(1.28 * Math.cos(a - 0.24), 1.28 * Math.sin(a - 0.24));
                path.arc(0, 0, 1.28, a - 0.24, a + 0.24);
            }
        }, { isLine: true }),
        ...BUILDERS.barrel!("", 0).parts,
    ] } : { reach: action ? 1.5 : 1.06, parts: [
        ...(action ? [part(0xffb347, (path) => {
            for (let i = 0; i < 10; i++) {
                const a = i * Math.PI / 5;
                addLine(path, [[1.2 * Math.cos(a), 1.2 * Math.sin(a)], [1.5 * Math.cos(a), 1.5 * Math.sin(a)]]);
            }
        }, { isLine: true, width: 1.1 })] : []),
        part(action ? 0xf2752e : 0xd9483b, discs([0, 0, 1])),
        part(action ? 0xffc14d : 0xe8695c, discs([0, 0, 0.72]), { outline: 0xa8362b, width: 0.8 }),
        part(0xffd34d, shape([[0, -0.48], [0.46, 0.32], [-0.46, 0.32]]), { outline: 0x3a3a3a, width: 0.8 }),
        part(0x3a3a3a, (path) => addLine(path, [[0, -0.17], [0, 0.05]]), { isLine: true, width: 0.8 }),
        part(0x3a3a3a, discs([0, 0.19, 0.06]), { outline: "none" }),
    ] }),
    // A horseshoe, its white ends in front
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
        }),
        part(0xeef1f4, both((path, side) => path.rect(0.56, side > 0 ? 0.42 : -1, 0.42, 0.58)), { outline: 0x9aa2ab }),
        ...(action ? [part(0xffd34d, shape([[1.02, -0.72], [1.34, -0.3], [1.1, -0.22], [1.38, 0.34], [1.02, 0.72], [1.14, 0.26], [0.94, 0.14], [1.16, -0.3]]), { outline: 0xa8761a, width: 0.7 })] : []),
    ] }),
    // White with a green cross, on four thin legs
    repairer: () => ({ reach: 1.3, parts: [
        part(0x5b626c, (path) => {
            for (const a of [0.7, 2.35, 3.93, 5.58]) addLine(path, [[0.6 * Math.cos(a), 0.6 * Math.sin(a)], [1.14 * Math.cos(a), 1.14 * Math.sin(a)]]);
        }, { isLine: true, width: 1.3 }),
        part(0x6b727c, discs(...[0.7, 2.35, 3.93, 5.58].map((a) => [1.14 * Math.cos(a), 1.14 * Math.sin(a), 0.17] as const)), { width: 0.8 }),
        part(0xf2f4f6, discs([0, 0, 0.88]), { outline: 0xa9b0b8 }),
        part(0x3fbf5f, (path) => {
            path.rect(-0.15, -0.5, 0.3, 1);
            path.rect(-0.5, -0.15, 1, 0.3);
        }, { outline: "none" }),
    ] }),
    // A drill with a collar; on its way below the ground only a mound
    burrower: (action) => (action === "dig" || action === "burst" ? { reach: 1.1, around: mound(action === "burst"), parts: [] } : {
        reach: 1.3, ...(action ? { around: mound(false) } : {}), parts: [
            part(0xc98b4a, shape([[-0.75, -0.82], [0.12, -0.82], [1.3, 0], [0.12, 0.82], [-0.75, 0.82]])),
            part(0x94612c, (path) => {
                for (const x of [-0.12, 0.3, 0.7]) addLine(path, [[x, -0.78 + Math.max(0, x) * 0.68], [x + 0.2, 0.72 - Math.max(0, x) * 0.72]]);
            }, { isLine: true, width: 0.85 }),
            part(0x6b727c, box(-1.02, -0.72, 0.42, 1.44, 0.15)),
        ],
    }),
    // A leech with its mouth in front; it draws itself together before it leaps
    sucker: (action) => {
        const back = action === "leap" ? -0.92 : -1.4;
        return { reach: 1.35, parts: [
            part(0xa23a5e, (path) => {
                path.moveTo(back, 0);
                path.quadraticCurveTo(-0.62, -1.06, 0.62, -0.64);
                path.quadraticCurveTo(1.02, 0, 0.62, 0.64);
                path.quadraticCurveTo(-0.62, 1.06, back, 0);
                path.closePath();
            }),
            part(0x782844, (path) => {
                for (const x of action === "leap" ? [-0.48, -0.2, 0.08] : [-0.75, -0.32, 0.1]) {
                    path.moveTo(x, -0.52);
                    path.quadraticCurveTo(x + 0.2, 0, x, 0.52);
                }
            }, { isLine: true, width: 0.75 }),
            part(0xe58ba8, discs([0.74, 0, 0.34]), { outline: 0x782844, width: 0.8 }),
        ] };
    },
    // A wooden frame. Loaded, the arm is drawn back with a stone in its bowl; empty, it lies in front
    catapult: (action) => {
        const bowl = action === "empty" ? 0.86 : -0.72;
        return { reach: 1.25, parts: [
            part(0x8a5a33, both((path, side) => path.roundRect(-1.15, side * 0.74 - 0.15, 2.2, 0.3, 0.06))),
            part(0xa5713f, (path) => {
                for (const x of [-0.98, 0.42]) path.roundRect(x, -0.74, 0.28, 1.48, 0.06);
            }),
            part(0xc08a52, box(Math.min(bowl, 0.5), -0.15, Math.abs(bowl - 0.5) + 0.1, 0.3, 0.1)),
            part(0x8a5a33, discs([bowl, 0, 0.4])),
            ...(action === "empty" ? [part(0x6e4626, discs([bowl, 0, 0.2]), { outline: "none" })] : [
                part(0x8d95a0, (path) => addPolygon(path, bowl, 0, 7, 0.2, 0.29), { outline: 0x5f6670, width: 0.8 }),
            ]),
        ] };
    },
    stone: (action) => (action === "acidglob" ? zoneMobRound("acidglob")?.() : undefined) ?? { reach: 1.08, parts: [
        part(0x8d95a0, (path) => addPolygon(path, 0, 0, STONE.length, 0.4, (i) => STONE[i]), { outline: 0x5f6670 }),
        part(0xa7afb9, shape([[-0.45, -0.6], [0.2, -0.72], [0.4, -0.2], [-0.2, 0.05], [-0.65, -0.15]]), { outline: "none" }),
    ] },
    // Five shards that stand up from one foot, the largest in front
    cluster: () => ({ reach: 1.2, isUpright: true, parts: SHARDS.flatMap(([x, y, turn, size, color]) => {
        const at = (px: number, py: number): [number, number] => [x + size * (px * Math.cos(turn) - py * Math.sin(turn)), y + size * (px * Math.sin(turn) + py * Math.cos(turn))];
        return [
            part(color, shape([at(0, -1), at(0.36, -0.4), at(0.3, 0.52), at(-0.3, 0.52), at(-0.36, -0.4)])),
            part(0xffffff, shape([at(0, -0.8), at(0, 0.36), at(-0.17, 0.36), at(-0.2, -0.36)]), { outline: "none" }),
        ];
    }) }),
    // A triangle of glass, one corner in front, whose heart is only lit while it works
    prism: (action) => ({ reach: 1.2, parts: [
        part(0xcfd8f7, (path) => addPolygon(path, 0, 0, 3, 0, 1.2), { outline: 0x6f79bd }),
        part(action ? 0xffffff : 0x9aa6e0, (path) => addPolygon(path, 0, 0, 3, 0, 0.55), { outline: action ? 0xf14e54 : 0x6f79bd, width: 0.7 }),
    ] }),
    // A flame that leans back as it runs
    ember: () => ({ reach: 1.25, parts: [
        part(0xf2752e, (path) => {
            path.moveTo(0.95, -0.16);
            path.bezierCurveTo(0.8, -1.12, -0.25, -0.86, -0.52, -0.32);
            path.bezierCurveTo(-0.16, -0.38, -0.2, -0.05, -1.25, -0.05);
            path.bezierCurveTo(-0.56, 0.76, 0.8, 1.02, 0.95, 0.06);
            path.closePath();
        }, { outline: 0xa63f12 }),
        part(0xffd34d, (path) => {
            path.moveTo(0.68, 0);
            path.bezierCurveTo(0.56, -0.54, 0.06, -0.28, -0.24, 0.03);
            path.bezierCurveTo(0.16, 0.52, 0.6, 0.47, 0.68, 0);
            path.closePath();
        }, { outline: "none" }),
    ] }),
    // A slab with a cross, which glows while something is about to rise
    tombstone: (action) => ({ reach: 1.15, isUpright: true, parts: [
        part(0x43363c, (path) => path.ellipse(0, 0.86, 1.12, 0.3, 0, 0, 7), { outline: "none" }),
        part(0x9aa0ab, (path) => {
            path.moveTo(-0.74, 0.9);
            path.lineTo(-0.74, -0.32);
            path.arc(0, -0.32, 0.74, Math.PI, 0);
            path.lineTo(0.74, 0.9);
            path.closePath();
        }, { outline: action ? 0x3f9f80 : 0x5b616c }),
        part(action ? RISING : 0x5f6570, (path) => {
            addLine(path, [[0, -0.66], [0, 0.42]]);
            addLine(path, [[-0.36, -0.26], [0.36, -0.26]]);
        }, { isLine: true, width: 1.5 }),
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
        ctx.fill(new Path2D("M-.42 -.3a.17 .12 0 1 0 .34 0a.17 .12 0 1 0 -.34 0M.12 .3a.13 .09 0 1 0 .26 0a.13 .09 0 1 0 -.26 0"));
    } else if (look === "acid") {
        addLoop(path, PUDDLE.map((r, i) => ({ x: r * Math.cos(turn + i * 0.698), y: r * Math.sin(turn + i * 0.698) })));
        ctx.globalAlpha *= 0.85;
        ctx.fillStyle = colors.fill(0x9dbb1c);
        ctx.fill(path);
        ctx.fillStyle = colors.fill(0xc3e02f);
        ctx.fill(new Path2D(ACID));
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
        ctx.fill(new Path2D("M-.5 -.2a.2 .2 0 1 0 .4 0a.2 .2 0 1 0 -.4 0M.1 .3a.26 .26 0 1 0 .52 0a.26 .26 0 1 0 -.52 0M.2 -.5a.13 .13 0 1 0 .26 0a.13 .13 0 1 0 -.26 0"));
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
            ctx.fill(new Path2D("M-.62 -.2L-.2 -.62L.06 -.62L-.62 .06Z"));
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

interface SpriteEntry {
    readonly canvas: HTMLCanvasElement;
    readonly pixels: number;
    readonly extent: number;
    lastFrame: number;
    useSeq: number;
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

    public releaseCanvas(canvas: HTMLCanvasElement, allowPool = true): void {
        const px = canvas.width * canvas.height;
        if (
            allowPool &&
            px > 0 &&
            this.pool.length < this.maxPoolEntries &&
            this._poolPixels + px <= this.maxPoolPixels &&
            this._activePixels + this._poolPixels + px <= this.maxPixels
        ) {
            this.pool.push(canvas);
            this._poolPixels += px;
        } else {
            releaseCanvasBacking(canvas);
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
    private readonly budget: SpriteBudget;
    private pixels = 0;
    private artRev = -1;
    private frame = 0;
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
        this.frame++;
        this.createdThisFrame = 0;
    }

    public clear(): void {
        for (const entry of this.images.values()) {
            this.budget.adjustActivePixels(-entry.pixels);
            this.budget.releaseCanvas(entry.canvas, true);
        }
        this.images.clear();
        this.pixels = 0;
    }

    /** Discards every sprite without returning lost canvases to the reuse pool. */
    public discardAll(): void {
        for (const entry of this.images.values()) {
            this.budget.adjustActivePixels(-entry.pixels);
            releaseCanvasBacking(entry.canvas);
        }
        this.images.clear();
        this.pixels = 0;
    }

    private touch(key: string, entry: SpriteEntry): void {
        entry.useSeq = ++this.budget.useSeq;
        if (entry.lastFrame !== this.frame) {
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
        this.images.delete(key);
        this.pixels -= entry.pixels;
        this.budget.adjustActivePixels(-entry.pixels);
        this.budget.releaseCanvas(entry.canvas, allowPool);
    }

    private insert(key: string, canvas: HTMLCanvasElement, extent: number, protect?: SpriteEntry): SpriteEntry {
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
    ): { base: SpriteEntry; tint?: SpriteEntry } {
        this.budget.syncEpoch();
        const rev = zoneMobsRevision();
        if (this.artRev !== rev) {
            this.clear();
            this.artRev = rev;
        }
        const clampedSize = Math.max(1, size);
        const sizeBucket = clampedSize <= 1 ? 0 : Math.ceil(Math.log2(clampedSize) * this.sizeSteps);
        const bucketRadius = sizeBucket <= 0 ? 1 : Math.max(1, Math.ceil(2 ** (sizeBucket / this.sizeSteps)));
        const borderBucket = border <= 0 ? 0 : Math.round(Math.log2(border) * 10);
        const qBorder = border <= 0 ? 0 : 2 ** (borderBucket / 10);

        // Allow for square corners, the longest outlines and antialiasing.
        const reach = Math.max(1.6, body.reach) + qBorder;
        const rawHalf = Math.ceil(bucketRadius * reach + 1);
        const capped = rawHalf > this.maxHalf;
        const half = capped ? this.maxHalf : rawHalf;
        const rasterRadius = capped ? (this.maxHalf - 1) / reach : bucketRadius;
        const sizeKey = capped ? -this.maxHalf : sizeBucket;
        const extent = half / rasterRadius;

        const baseKey = `${body.key}:${sizeKey}:${borderBucket}:${paint}`;
        let base = this.images.get(baseKey);
        if (base) {
            this.touch(baseKey, base);
        } else {
            const side = half * 2;
            const canvas = this.acquireCanvas(side);
            const brush = canvas.getContext("2d")!;
            brush.setTransform(rasterRadius, 0, 0, rasterRadius, half, half);
            brush.lineJoin = brush.lineCap = "round";
            drawMobBody(brush, body, qBorder, colors);
            base = this.insert(baseKey, canvas, extent);
        }

        if (damage <= 0.004) return { base };

        // Exact f200 damage flash overlay: red (#ff0000) for f <= 0.9, white (#ffffff) for f > 0.9.
        const white = damage > 0.9;
        const silKey = `~${white ? "w" : "r"}:${body.key}:${sizeKey}:${borderBucket}`;
        let tint = this.images.get(silKey);
        if (tint) {
            this.touch(silKey, tint);
        } else {
            const side = base.canvas.width;
            const canvas = this.acquireCanvas(side);
            const brush = canvas.getContext("2d")!;
            brush.setTransform(1, 0, 0, 1, 0, 0);
            brush.globalCompositeOperation = "source-over";
            brush.drawImage(base.canvas, 0, 0);
            brush.globalCompositeOperation = "source-in";
            brush.fillStyle = white ? "#ffffff" : "#ff0000";
            brush.fillRect(0, 0, side, side);
            brush.globalCompositeOperation = "source-over";
            tint = this.insert(silKey, canvas, base.extent, base);
        }
        return { base, tint };
    }

    /** The destination already has the body's position, orientation, opacity and scale (one unit per radius). */
    public draw(ctx: CanvasRenderingContext2D, body: Look, size: number, border: number, paint: string, colors: BodyColors, damage = 0): void {
        if (!body.parts.length) return;
        const { base, tint } = this.getEntry(body, size, border, paint, colors, damage);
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
        const { base, tint } = this.getEntry(body, size, border, paint, colors, damage);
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
