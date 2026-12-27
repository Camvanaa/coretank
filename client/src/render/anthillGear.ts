import { WEAPON_BY_ID } from "../../../shared/src";
import { both, box, discs, part, shape, type BodyColors, type BodyPart, type MobBody } from "./mobParts";

export type AnthillGunId = "acidsprayer" | "leafblade" | "pheromone" | "broodcannon";

const PI = Math.PI;
const PI2 = Math.PI * 2;
const none = { outline: "none" } as const;

// Unified Ant Nest chitin exoskeleton palette (flat, uniform dark outlines, zero shadows/gradients/glow)
const CHITIN_DARK = 0x4d3122, CHITIN_MID = 0x7c4a2e, CHITIN_LIGHT = 0xa86842, CHITIN_INK = 0x24140c;

// Water — Acid Sprayer
const ACID_DEEP = 0x1a7f8e, ACID_BRIGHT = 0x42e0d4, ACID_FOAM = 0xdffef9, ACID_INK = 0x0e383b;

// Grass — Leafblade
const LEAF_DARK = 0x268a44, LEAF_MID = 0x47bd58, LEAF_VEIN = 0x9ef06c, LEAF_INK = 0x14381e;

// Wind — Pheromone Gun
const ANTENNA = 0xe8a23e, PHERO_DEEP = 0x249e82, PHERO_MINT = 0x52e3b8, PHERO_PALE = 0xd6fff2, PHERO_INK = 0x10382e;

// Physical — Brood Cannon
const BROOD_AMBER = 0xd99b43, EGG_BASE = 0xf2e3c2, EGG_BAND = 0xc99c58, EGG_LIGHT = 0xfff8e8;

// VisualEvent & TetherKind.Duel color tags matching server/src/Entity/Tank/Projectile/AnthillShots.ts
export const ANTHILL_BURST_COLORS = {
    acid: 0x36dfd2,
    leaf: 0x56c95e,
    pheromone: 0x4ae0b5,
    brood: 0xdba046,
} as const;

export const PHEROMONE_MARK_COLOR = 0x48c9a9;

const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const bar = (x0: number, x1: number, halfH: number, r = 0) => box(x0, -halfH, x1 - x0, halfH * 2, r);
const hullClear = (s: number) => 56 - s * 0.5;

/** Overhang of each Ant Nest barrel beyond its muzzle and to each side, in barrel widths. */
export const ANTHILL_LOOK_REACH: Readonly<Record<AnthillGunId, readonly [front: number, side: number]>> = {
    acidsprayer: [0.44, 0.96],
    leafblade: [0.46, 1.04],
    pheromone: [0.54, 1.02],
    broodcannon: [0.48, 0.98],
};

/** Original flat geometric Ant Nest barrels with distinct loaded / unloaded firing poses. */
export const ANTHILL_BARREL_BUILDERS: Readonly<Record<AnthillGunId, (s: number, w: number, loaded: boolean) => readonly BodyPart[]>> = {
    // Bulbous chitin abdomen mortar with wide dorsal aqua acid sac and beveled spout.
    acidsprayer: (s, w, loaded) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 44);
        const sacX = vis0 + (hs - vis0) * 0.44;
        const nozzleX = hs - w * 0.04;
        const tipX = hs + w * 0.24;
        const parts: BodyPart[] = [
            // Base chitin breech
            part(CHITIN_DARK, bar(-hs, nozzleX, hw * 0.88, w * 0.08), { outline: CHITIN_INK }),
            // Flared beveled spout nozzle
            part(CHITIN_MID, shape([
                [nozzleX - 4, -hw * 0.64],
                [tipX, -hw * 1.02],
                [tipX + w * 0.08, -hw * 0.66],
                [tipX + w * 0.08, hw * 0.66],
                [tipX, hw * 1.02],
                [nozzleX - 4, hw * 0.64],
            ]), { outline: CHITIN_INK, width: 0.72 }),
            // Dark spout mouth recess
            part(ACID_INK, bar(nozzleX + 2, tipX + w * 0.03, hw * 0.5, w * 0.06), none),
            // Wide sculpted chitin abdomen clasp plates cradling the bulging acid gland
            part(CHITIN_LIGHT, shape([
                [vis0 - 3, -hw * 0.96],
                [sacX, -hw * 1.54],
                [nozzleX + 2, -hw * 0.94],
                [nozzleX + 2, hw * 0.94],
                [sacX, hw * 1.54],
                [vis0 - 3, hw * 0.96],
            ]), { outline: CHITIN_INK, width: 0.76 }),
            // Rear chitin segment collar
            part(CHITIN_DARK, bar(vis0 - 3, vis0 + Math.min(w * 0.2, 9), hw * 1.08, w * 0.06), { outline: CHITIN_INK, width: 0.56 }),
            // Large vivid dorsal aqua acid reservoir dome (crisp oval window clearly readable at 32px)
            part(ACID_INK, (path) => { path.ellipse(sacX + w * 0.02, 0, Math.max(10, (nozzleX - vis0) * 0.44), hw * 1.06, 0, 0, PI2); }, { outline: CHITIN_INK, width: 0.54 }),
            part(ACID_DEEP, (path) => { path.ellipse(sacX + w * 0.02, 0, Math.max(8, (nozzleX - vis0) * 0.37), hw * 0.9, 0, 0, PI2); }, none),
            part(ACID_BRIGHT, (path) => { path.ellipse(sacX + w * 0.03, 0, Math.max(6, (nozzleX - vis0) * 0.3), hw * 0.72, 0, 0, PI2); }, none),
            part(ACID_FOAM, discs([sacX + w * 0.1, -hw * 0.24, hw * 0.24]), none),
        ];
        if (loaded) {
            parts.push(
                part(ACID_BRIGHT, discs([tipX + w * 0.06, 0, hw * 0.54]), { outline: ACID_INK, width: 0.62 }),
                part(ACID_FOAM, discs([tipX + w * 0.12, -hw * 0.14, hw * 0.2]), none),
            );
        }
        return parts;
    },

    // Wide chitin mandible pincer yoke gripping a broad transverse emerald serrated leaf-crescent.
    leafblade: (s, w, loaded) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 38);
        const yokeX = vis0 + Math.min(w * 0.26, 13);
        const jawTip = hs + w * 0.34;
        const parts: BodyPart[] = [
            part(CHITIN_DARK, bar(-hs, yokeX + 6, hw * 0.88, w * 0.06), { outline: CHITIN_INK }),
            // Curved outer ant-mandible pincer jaws
            part(CHITIN_MID, both((path, side) => shape([
                [yokeX - 2, side * hw * 0.46],
                [yokeX + w * 0.2, side * hw * 1.44],
                [hs + w * 0.04, side * hw * 1.66],
                [jawTip, side * hw * 1.12],
                [jawTip - w * 0.2, side * hw * 0.82],
                [hs - w * 0.1, side * hw * 1.04],
                [yokeX + 4, side * hw * 0.36],
            ])(path)), { outline: CHITIN_INK, width: 0.76 }),
            // Inner serrated chitin tooth ridge on each mandible
            part(CHITIN_LIGHT, both((path, side) => shape([
                [yokeX + 5, side * hw * 0.52],
                [hs - w * 0.08, side * hw * 1.14],
                [hs + w * 0.12, side * hw * 0.96],
                [hs - w * 0.12, side * hw * 0.78],
            ])(path)), none),
            // Chitin collar ridge
            part(CHITIN_LIGHT, bar(vis0 - 2, yokeX, hw * 1.06, w * 0.07), { outline: CHITIN_INK, width: 0.64 }),
            part(CHITIN_INK, bar(yokeX, hs - w * 0.06, hw * 0.34, w * 0.04), none),
        ];
        if (loaded) {
            // Broad transverse emerald serrated leaf-crescent seated across the open jaws
            const lx = hs + w * 0.1;
            parts.push(
                part(LEAF_MID, shape([
                    [lx + w * 0.34, 0],
                    [lx + w * 0.22, -hw * 0.62],
                    [lx + w * 0.3, -hw * 0.94],
                    [lx + w * 0.12, -hw * 1.32],
                    [lx - w * 0.04, -hw * 1.78],
                    [lx - w * 0.24, -hw * 1.24],
                    [lx - w * 0.14, 0],
                    [lx - w * 0.24, hw * 1.24],
                    [lx - w * 0.04, hw * 1.78],
                    [lx + w * 0.12, hw * 1.32],
                    [lx + w * 0.3, hw * 0.94],
                    [lx + w * 0.22, hw * 0.62],
                ]), { outline: LEAF_INK, width: 0.68 }),
                part(LEAF_VEIN, shape([
                    [lx + w * 0.12, 0],
                    [lx - w * 0.02, -hw * 1.24],
                    [lx - w * 0.1, 0],
                    [lx - w * 0.02, hw * 1.24],
                ]), none),
            );
        }
        return parts;
    },

    // Slender chitin scent injector flanked by bold elbowed amber-gold ant antennae & bright mint scent beads.
    pheromone: (s, w, loaded) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 4, hs - 48);
        const collarEnd = vis0 + Math.min(w * 0.24, 9);
        const antTip = hs + w * 0.44;
        const bayStart = collarEnd + 2;
        const bayEnd = hs - w * 0.04;
        const step = Math.max(9, (bayEnd - bayStart) / 3);
        const parts: BodyPart[] = [];
        if (loaded) {
            // Bold wind-mint pheromone needle dart protruding past the antenna tips
            parts.push(
                part(PHERO_MINT, shape([
                    [hs + w * 0.54, 0],
                    [hs + w * 0.02, -hw * 0.72],
                    [hs - w * 0.14, -hw * 0.36],
                    [hs - w * 0.14, hw * 0.36],
                    [hs + w * 0.02, hw * 0.72],
                ]), { outline: PHERO_INK, width: 0.64 }),
                part(PHERO_PALE, shape([
                    [hs + w * 0.42, 0],
                    [hs + w * 0.06, -hw * 0.28],
                    [hs - w * 0.04, 0],
                    [hs + w * 0.06, hw * 0.28],
                ]), none),
            );
        }
        parts.push(
            part(CHITIN_DARK, bar(-hs, hs + w * 0.04, hw * 0.86, w * 0.07), { outline: CHITIN_INK }),
            // Bold elbowed amber-gold ant antennae with sensory club tips (unmistakable at 32px)
            part(ANTENNA, both((path, side) => shape([
                [collarEnd - 2, side * hw * 0.62],
                [collarEnd + w * 0.22, side * hw * 1.82],
                [hs + w * 0.08, side * hw * 1.94],
                [antTip, side * hw * 1.18],
                [antTip - w * 0.22, side * hw * 0.86],
                [hs - w * 0.02, side * hw * 1.38],
                [collarEnd + w * 0.2, side * hw * 1.24],
                [collarEnd + 5, side * hw * 0.46],
            ])(path)), { outline: CHITIN_INK, width: 0.66 }),
            // Club tips at ends of antennae
            part(PHERO_MINT, both((path, side) => discs([antTip - w * 0.06, side * hw * 1.06, hw * 0.24])(path)), { outline: PHERO_INK, width: 0.42 }),
            // Segmented chitin breech collar
            part(CHITIN_LIGHT, bar(vis0 - 2, collarEnd, hw * 1.12, w * 0.07), { outline: CHITIN_INK, width: 0.64 }),
            // Dorsal scent channel + 3 bright preview beads (live overlay paints exact 0..3 active marks over them)
            part(PHERO_INK, bar(bayStart - 1, bayEnd + 1, hw * 0.52, w * 0.1), { outline: CHITIN_INK, width: 0.4 }),
            part(PHERO_MINT, (path) => {
                for (let i = 0; i < 2; i++) {
                    const cx = bayStart + step * (i + 0.5);
                    path.moveTo(cx + hw * 0.24, 0);
                    path.arc(cx, 0, hw * 0.24, 0, PI2);
                }
            }, none),
            part(PHERO_PALE, discs([bayStart + step * 2.5, 0, hw * 0.24]), none),
        );
        return parts;
    },

    // Heavy ribbed chitin nursery chamber cradling a prominent banded ivory-amber brood egg.
    broodcannon: (s, w, loaded) => {
        const hs = s * 0.5, hw = w * 0.5;
        const vis0 = Math.max(hullClear(s) - 2, hs - 44);
        const collarEnd = vis0 + Math.min(w * 0.24, 12);
        const jawTip = hs + w * 0.34;
        const eggX = hs + w * 0.06;
        const parts: BodyPart[] = [
            part(CHITIN_DARK, bar(-hs, hs - w * 0.02, hw * 0.94, w * 0.08), { outline: CHITIN_INK }),
            // Broad curved nursery carapace cradle jaws
            part(CHITIN_MID, both((path, side) => shape([
                [collarEnd - 2, side * hw * 0.56],
                [collarEnd + w * 0.22, side * hw * 1.48],
                [hs - w * 0.02, side * hw * 1.62],
                [jawTip, side * hw * 1.08],
                [jawTip - w * 0.2, side * hw * 0.72],
                [hs - w * 0.12, side * hw * 1.02],
                [collarEnd + 4, side * hw * 0.42],
            ])(path)), { outline: CHITIN_INK, width: 0.76 }),
            // Amber dorsal ribs framing the brood chamber
            part(BROOD_AMBER, both((path, side) => shape([
                [collarEnd + 4, side * hw * 0.68],
                [hs - w * 0.08, side * hw * 1.3],
                [hs + w * 0.08, side * hw * 1.12],
                [hs - w * 0.14, side * hw * 0.86],
            ])(path)), none),
            // Recessed dark brood bay
            part(CHITIN_INK, bar(collarEnd, hs + w * 0.02, hw * 0.6, w * 0.1), none),
            // Heavy chitin collar
            part(CHITIN_LIGHT, bar(vis0 - 2, collarEnd, hw * 1.12, w * 0.07), { outline: CHITIN_INK, width: 0.66 }),
        ];
        if (loaded) {
            // Prominent banded ivory brood egg nestled in the nursery jaws
            parts.push(
                part(EGG_BASE, (path) => { path.ellipse(eggX, 0, w * 0.4, hw * 0.74, 0, 0, PI2); }, { outline: CHITIN_INK, width: 0.68 }),
                part(BROOD_AMBER, bar(eggX - w * 0.1, eggX + w * 0.1, hw * 0.68, w * 0.03), none),
                part(EGG_LIGHT, (path) => { path.ellipse(eggX + w * 0.12, -hw * 0.24, w * 0.14, hw * 0.18, 0, 0, PI2); }, none),
            );
        }
        return parts;
    },
};

/** Original flat geometric projectile sprites (each clearly carries its `team` color). */
export const ANTHILL_SHOT_BUILDERS: Readonly<Record<AnthillGunId, (team: number) => MobBody>> = {
    // Plump aqua-teal acid glob with team shell, bright inner droplet, and crisp foam dots.
    acidsprayer: (team) => ({
        reach: 1.32,
        parts: [
            part(team, (path) => {
                path.moveTo(-1.26, 0);
                path.quadraticCurveTo(-0.32, -1.04, 0.34, -0.94);
                path.arc(0.2, 0, 0.96, -1.36, 1.36);
                path.quadraticCurveTo(-0.32, 1.04, -1.26, 0);
                path.closePath();
            }),
            part(ACID_DEEP, discs([0.14, 0, 0.72]), { outline: ACID_INK, width: 0.42 }),
            part(ACID_BRIGHT, discs([0.2, 0, 0.5]), none),
            part(ACID_FOAM, discs([0.36, -0.2, 0.18], [-0.14, 0.16, 0.12]), none),
        ],
    }),

    // Wide transverse emerald serrated leaf-crescent matching exact 108 x 38 OBB at core radius 26.
    leafblade: (team) => ({
        reach: 2.15,
        parts: [
            // Team-colored outer backing silhouette for instant ally/enemy clarity
            part(team, shape([
                [0.72, 0],
                [0.52, -0.78], [0.64, -1.16], [0.34, -1.58], [0.06, -2.08],
                [-0.44, -1.78], [-0.56, -1.08], [-0.66, 0],
                [-0.56, 1.08], [-0.44, 1.78],
                [0.06, 2.08], [0.34, 1.58], [0.64, 1.16], [0.52, 0.78],
            ])),
            // Rich emerald serrated leaf body
            part(LEAF_MID, shape([
                [0.54, 0],
                [0.36, -0.66], [0.46, -1.04], [0.22, -1.42], [-0.04, -1.84],
                [-0.3, -1.54], [-0.36, -0.92], [-0.42, 0],
                [-0.36, 0.92], [-0.3, 1.54],
                [-0.04, 1.84], [0.22, 1.42], [0.46, 1.04], [0.36, 0.66],
            ]), { outline: LEAF_INK, width: 0.4 }),
            // Darker inner trailing leaf shade band
            part(LEAF_DARK, shape([
                [0.02, -1.48], [-0.22, -1.26], [-0.3, 0], [-0.22, 1.26], [0.02, 1.48], [0.08, 0],
            ]), none),
            // Bright central midrib & angled lateral leaf veins
            part(LEAF_VEIN, (path) => {
                path.moveTo(0.06, -1.54); path.lineTo(0.14, 0); path.lineTo(0.06, 1.54);
                path.moveTo(0.12, -0.84); path.lineTo(-0.22, -1.16);
                path.moveTo(0.14, -0.34); path.lineTo(-0.24, -0.58);
                path.moveTo(0.14, 0.34); path.lineTo(-0.24, 0.58);
                path.moveTo(0.12, 0.84); path.lineTo(-0.22, 1.16);
            }, { isLine: true, width: 0.44 }),
        ],
    }),

    // Slender wind-mint pheromone needle dart with team-colored swept fins.
    pheromone: (team) => ({
        reach: 1.62,
        parts: [
            part(team, shape([
                [1.56, 0], [0.22, -0.88], [-0.36, -0.62], [-0.14, -0.26],
                [-1.18, -0.52], [-0.84, 0], [-1.18, 0.52], [-0.14, 0.26],
                [-0.36, 0.62], [0.22, 0.88],
            ])),
            part(PHERO_MINT, shape([[1.28, 0], [0.2, -0.44], [-0.52, 0], [0.2, 0.44]]), none),
            part(PHERO_PALE, shape([[1.02, 0], [0.24, -0.18], [-0.18, 0], [0.24, 0.18]]), none),
        ],
    }),

    // Banded ivory-cream brood egg with team chitin rear cap.
    broodcannon: (team) => ({
        reach: 1.28,
        parts: [
            part(team, (path) => { path.ellipse(0, 0, 1.22, 0.92, 0, 0, PI2); }),
            part(EGG_BASE, (path) => { path.ellipse(0.08, 0, 0.94, 0.68, 0, 0, PI2); }, { outline: CHITIN_INK, width: 0.42 }),
            part(EGG_BAND, box(-0.2, -0.64, 0.34, 1.28, 0.08), none),
            part(EGG_LIGHT, (path) => { path.ellipse(0.36, -0.22, 0.26, 0.14, 0, 0, PI2); }, none),
        ],
    }),
};

const fragmentCache = new Map<string, MobBody & { readonly key: string }>();

export function isAnthillFragmentShot(kind: string): kind is "broodcannon" {
    return kind === "broodcannon";
}

/** Hatched BroodAnt unit sprite (`broodcannon` with `StyleFlags.isFragment`), team-colored gaster + chitin thorax & mandibles. */
export function anthillFragmentLook(_kind: "broodcannon", team: number): MobBody & { readonly key: string } {
    const key = `anthillfrag:broodant:${team}`;
    let look = fragmentCache.get(key);
    if (!look) {
        look = {
            key,
            reach: 1.54,
            parts: [
                // 3 pairs of flat angled chitin ant legs
                part(CHITIN_INK, (path) => {
                    for (const side of [-1, 1]) {
                        path.moveTo(0.28, side * 0.26); path.lineTo(0.68, side * 0.94);
                        path.moveTo(0.0, side * 0.28); path.lineTo(0.04, side * 1.1);
                        path.moveTo(-0.3, side * 0.26); path.lineTo(-0.78, side * 0.98);
                    }
                }, { isLine: true, width: 0.56 }),
                // Twin front mandibles
                part(CHITIN_DARK, both((path, side) => shape([
                    [0.72, side * 0.16],
                    [1.26, side * 0.46],
                    [1.38, side * 0.14],
                    [0.92, side * 0.12],
                ])(path)), { outline: CHITIN_INK, width: 0.36 }),
                // Rear oval gaster abdomen carrying exact team color
                part(team, (path) => { path.ellipse(-0.62, 0, 0.62, 0.48, 0, 0, PI2); }),
                part(CHITIN_DARK, box(-0.74, -0.4, 0.2, 0.8, 0.04), none),
                // Compact chitin thorax
                part(CHITIN_MID, discs([0.04, 0, 0.34]), { outline: CHITIN_INK, width: 0.38 }),
                // Ant head
                part(CHITIN_LIGHT, discs([0.62, 0, 0.36]), { outline: CHITIN_INK, width: 0.38 }),
                part(CHITIN_INK, discs([0.74, -0.15, 0.09], [0.74, 0.15, 0.09]), none),
            ],
        };
        fragmentCache.set(key, look);
    }
    return look;
}

/** Flat jagged crack lines over a damaged Leafblade shot (`guardPercent` 1..100). */
export function drawLeafBladeCracks(ctx: CanvasRenderingContext2D, guardPercent: number): void {
    if (guardPercent <= 0 || guardPercent >= 90) return;
    ctx.save();
    ctx.strokeStyle = "#14381e";
    ctx.lineWidth = 0.16;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(0.42, -0.58); ctx.lineTo(0.02, -0.44); ctx.lineTo(-0.28, -0.68);
    if (guardPercent < 55) {
        ctx.moveTo(0.42, 0.56); ctx.lineTo(0.04, 0.4); ctx.lineTo(-0.28, 0.66);
        ctx.moveTo(0.32, 0); ctx.lineTo(-0.18, 0.08);
    }
    ctx.stroke();
    ctx.restore();
}

/** Live barrel firing pose overlays driven by `barrelFlags >>> 1` (`acidsprayer`, `pheromone`, `broodcannon`). */
export function drawAnthillBarrelOverlay(
    ctx: CanvasRenderingContext2D,
    kind: string,
    size: number,
    width: number,
    charge: number,
): void {
    const hs = size * 0.5, hw = width * 0.5;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (kind === "acidsprayer") {
        const pct = clamp01(charge / 100);
        const vis0 = Math.max(hullClear(size) - 2, hs - 44);
        const sacX = vis0 + (hs - vis0) * 0.44;
        const nozzleX = hs - width * 0.04;
        const rx = Math.max(8, (nozzleX - vis0) * 0.37);
        const ry = hw * 0.9;
        // Clip live fill cleanly inside the oval acid sac window
        ctx.beginPath();
        ctx.ellipse(sacX + width * 0.02, 0, rx, ry, 0, 0, PI2);
        ctx.fillStyle = "#0e383b";
        ctx.fill();
        ctx.clip();
        if (pct > 0.04) {
            const left = sacX + width * 0.02 - rx;
            const fillW = rx * 2 * pct;
            ctx.fillStyle = pct >= 0.96 ? "#42e0d4" : "#1a7f8e";
            ctx.fillRect(left, -ry, fillW, ry * 2);
            if (pct > 0.45) {
                ctx.fillStyle = "#dffef9";
                ctx.beginPath();
                ctx.arc(left + fillW * 0.72, -hw * 0.22, hw * 0.2, 0, PI2);
                ctx.fill();
            }
        }
    } else if (kind === "pheromone") {
        const marks = Math.max(0, Math.min(3, charge));
        const vis0 = Math.max(hullClear(size) - 4, hs - 48);
        const collarEnd = vis0 + Math.min(width * 0.24, 9);
        const bayStart = collarEnd + 2;
        const bayEnd = hs - width * 0.04;
        const step = Math.max(9, (bayEnd - bayStart) / 3);
        // Repaint all 3 sockets so live gameplay shows exact 0..3 active marks cleanly separated
        for (let i = 0; i < 3; i++) {
            const cx = bayStart + step * (i + 0.5);
            ctx.beginPath();
            ctx.arc(cx, 0, hw * 0.23, 0, PI2);
            ctx.fillStyle = i < marks ? (marks >= 3 ? "#d6fff2" : "#52e3b8") : "#1d5246";
            ctx.fill();
        }
    } else if (kind === "broodcannon") {
        const ants = Math.max(0, Math.min(8, charge));
        if (ants > 0) {
            const vis0 = Math.max(hullClear(size) - 2, hs - 44);
            const collarEnd = vis0 + Math.min(width * 0.24, 12);
            // Draw brood-ant tally bar on the heavy breech collar, clear of the cradled egg
            const x0 = vis0;
            const x1 = collarEnd - 2;
            const barH = hw * 1.56;
            const filled = barH * (ants / 8);
            ctx.fillStyle = "#24140c";
            ctx.fillRect(x0, -barH * 0.5, x1 - x0, barH);
            ctx.fillStyle = ants >= 8 ? "#fff8e8" : "#d99b43";
            ctx.fillRect(x0 + 1, barH * 0.5 - filled, Math.max(2, x1 - x0 - 2), filled);
        }
    }
    ctx.restore();
}

/** Grounded Ant Nest weapon objects: `ground:anthill:acid` (acid pool) and `ground:anthill:egg` (incubating egg). */
export function drawAnthillGround(
    ctx: CanvasRenderingContext2D,
    name: string,
    radius: number,
    remainingTicks: number,
    teamHex: number,
    colors: BodyColors,
    now: number,
    calm: boolean,
): void {
    const teamFill = colors.fill(teamHex);
    const teamStroke = colors.outline(teamHex, "shade");

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (name === "ground:anthill:acid") {
        const total = Math.max(1, Math.ceil(WEAPON_BY_ID.acidsprayer.acid!.duration * 25));
        const life = clamp01(remainingTicks / total);

        // Soft flat footprint fill inside exact damage/vulnerability radius
        ctx.globalAlpha = 0.22;
        ctx.fillStyle = "#1a7f8e";
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, PI2);
        ctx.fill();

        // Organic smooth 8-lobed viscous flat aqua acid puddle
        ctx.globalAlpha = 0.74;
        const lobes = 8;
        ctx.beginPath();
        for (let i = 0; i < lobes; i++) {
            const a0 = (i * PI2) / lobes;
            const aMid = a0 + PI / lobes;
            const a1 = ((i + 1) * PI2) / lobes;
            const r0 = radius * (i % 2 ? 0.66 : 0.72);
            const rPeak = radius * (i % 2 ? 0.88 : 0.94);
            const r1 = radius * ((i + 1) % 2 ? 0.66 : 0.72);
            if (i === 0) ctx.moveTo(Math.cos(a0) * r0, Math.sin(a0) * r0);
            ctx.quadraticCurveTo(Math.cos(aMid) * rPeak, Math.sin(aMid) * rPeak, Math.cos(a1) * r1, Math.sin(a1) * r1);
        }
        ctx.closePath();
        ctx.fillStyle = "#42e0d4";
        ctx.fill();
        ctx.strokeStyle = "#0e383b";
        ctx.lineWidth = 4.5;
        ctx.stroke();

        // 4 crisp flat acid bubbles (steady in reduced motion)
        const bubbles: readonly [number, number, number, number][] = [
            [-0.36, -0.24, 0.13, 0],
            [0.34, -0.2, 0.11, 1.7],
            [-0.14, 0.34, 0.14, 3.1],
            [0.28, 0.26, 0.1, 4.6],
        ];
        ctx.globalAlpha = 0.9;
        for (const [bx, by, br, phase] of bubbles) {
            const pulse = calm ? 1 : 0.72 + 0.36 * ((now * 0.0022 + phase) % 1);
            const rr = radius * br * pulse;
            ctx.beginPath();
            ctx.arc(bx * radius, by * radius, rr, 0, PI2);
            ctx.fillStyle = "#dffef9";
            ctx.fill();
            ctx.strokeStyle = "#0e383b";
            ctx.lineWidth = 3;
            ctx.stroke();
        }

        // Exact team border & remaining duration arc
        ctx.globalAlpha = 0.94;
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, PI2);
        ctx.strokeStyle = teamStroke;
        ctx.lineWidth = 7.5;
        ctx.stroke();
        ctx.strokeStyle = teamFill;
        ctx.lineWidth = 3.8;
        ctx.stroke();

        if (life > 0.01) {
            ctx.beginPath();
            ctx.arc(0, 0, Math.max(10, radius - 9), -PI * 0.5, -PI * 0.5 + life * PI2);
            ctx.strokeStyle = "#dffef9";
            ctx.lineWidth = 3.2;
            ctx.stroke();
        }
    } else if (name === "ground:anthill:egg") {
        const total = Math.max(1, Math.ceil(WEAPON_BY_ID.broodcannon.brood!.hatchSec * 25));
        const progress = 1 - clamp01(remainingTicks / total);

        // Chitin nest ring + team indicator
        ctx.beginPath();
        ctx.arc(0, 0, radius * 1.18, 0, PI2);
        ctx.fillStyle = "#4d3122";
        ctx.fill();
        ctx.strokeStyle = teamStroke;
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.strokeStyle = teamFill;
        ctx.lineWidth = 2.6;
        ctx.stroke();

        // Banded ivory egg cracking open as hatch approaches
        const wobble = calm ? 0 : Math.sin(now * 0.032) * 0.14 * progress;
        ctx.rotate(wobble);
        ctx.beginPath();
        ctx.ellipse(0, 0, radius * 0.92, radius * 0.68, 0, 0, PI2);
        ctx.fillStyle = "#f2e3c2";
        ctx.fill();
        ctx.strokeStyle = "#24140c";
        ctx.lineWidth = 4.5;
        ctx.stroke();

        ctx.fillStyle = "#c99c58";
        ctx.fillRect(-radius * 0.18, -radius * 0.56, radius * 0.36, radius * 1.12);

        if (progress > 0.25) {
            ctx.beginPath();
            ctx.moveTo(-radius * 0.1, -radius * 0.58);
            ctx.lineTo(radius * 0.14, -radius * 0.1);
            ctx.lineTo(-radius * 0.12, radius * 0.2);
            ctx.lineTo(radius * 0.1, radius * 0.56);
            ctx.strokeStyle = "#24140c";
            ctx.lineWidth = 3.5;
            ctx.stroke();
        }

        // Hatch countdown arc
        ctx.beginPath();
        ctx.arc(0, 0, radius * 1.38, -PI * 0.5, -PI * 0.5 + progress * PI2);
        ctx.strokeStyle = "#dba046";
        ctx.lineWidth = 4;
        ctx.stroke();
    }
    ctx.restore();
}

/** Marker & same-map squadmates Pheromone target mark rendered on marked enemies via `TetherKind.Duel` (`PHEROMONE_MARK_COLOR`). */
export function drawPheromoneMark(
    ctx: CanvasRenderingContext2D,
    wx: number,
    wy: number,
    targetRadius: number,
    now: number,
    calm: boolean,
): void {
    const r = targetRadius + 16;
    const rot = calm ? 0 : now * 0.0022;
    ctx.save();
    ctx.translate(wx, wy);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Hexagonal wind-mint lock ring
    const traceHex = () => {
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
            const a = rot + (i * PI2) / 6;
            const x = Math.cos(a) * r, y = Math.sin(a) * r;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.closePath();
    };
    traceHex();
    ctx.strokeStyle = "#10382e";
    ctx.lineWidth = 6.5;
    ctx.stroke();
    traceHex();
    ctx.strokeStyle = "#52e3b8";
    ctx.lineWidth = 3.2;
    ctx.stroke();

    // 3 inward-pointing wind-mint scent chevrons at 120 deg intervals
    const chevDist = r + 10;
    const traceChevs = () => {
        ctx.beginPath();
        for (let i = 0; i < 3; i++) {
            const a = rot + (i * PI2) / 3;
            const cx = Math.cos(a) * chevDist, cy = Math.sin(a) * chevDist;
            const ix = -Math.cos(a), iy = -Math.sin(a), px = -iy, py = ix;
            ctx.moveTo(cx - ix * 10 + px * 8, cy - iy * 10 + py * 8);
            ctx.lineTo(cx + ix * 4, cy + iy * 4);
            ctx.lineTo(cx - ix * 10 - px * 8, cy - iy * 10 - py * 8);
        }
    };
    traceChevs();
    ctx.strokeStyle = "#10382e";
    ctx.lineWidth = 6;
    ctx.stroke();
    traceChevs();
    ctx.strokeStyle = "#d6fff2";
    ctx.lineWidth = 2.8;
    ctx.stroke();
    ctx.restore();
}

export function isAnthillBurstColor(color: number): boolean {
    return color === ANTHILL_BURST_COLORS.acid || color === ANTHILL_BURST_COLORS.leaf ||
        color === ANTHILL_BURST_COLORS.pheromone || color === ANTHILL_BURST_COLORS.brood;
}

/** Wall-clipped one-shot ShellBurst effects for Acid Sprayer, Leafblade shatter, Pheromone mark, and Brood hatch. */
export function drawAnthillBurst(
    ctx: CanvasRenderingContext2D,
    color: number,
    sx: number,
    sy: number,
    radius: number,
    scale: number,
    t: number,
    calm: boolean,
    clipPoly?: (ctx: CanvasRenderingContext2D) => void,
): void {
    const fade = Math.max(0, 1 - t);
    if (fade <= 0.01) return;
    const maxR = radius * scale;
    const grown = calm ? 0.9 : Math.min(1, 0.42 + 2.4 * t);

    ctx.save();
    if (clipPoly) {
        clipPoly(ctx);
        ctx.clip();
    }
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (color === ANTHILL_BURST_COLORS.acid) {
        ctx.globalAlpha = 0.24 * fade;
        ctx.fillStyle = "#42e0d4";
        ctx.beginPath();
        ctx.arc(sx, sy, maxR * grown, 0, PI2);
        ctx.fill();

        ctx.globalAlpha = 0.92 * fade;
        ctx.beginPath();
        ctx.arc(sx, sy, maxR * grown, 0, PI2);
        ctx.strokeStyle = "#0e383b";
        ctx.lineWidth = Math.max(2.5, 8 * scale);
        ctx.stroke();
        ctx.strokeStyle = "#42e0d4";
        ctx.lineWidth = Math.max(1.5, 4.5 * scale);
        ctx.stroke();

        // 6 flat splash droplets scattering out
        for (let i = 0; i < 6; i++) {
            const a = (i * PI2) / 6 + 0.25;
            const d = maxR * (0.45 + 0.45 * grown);
            ctx.beginPath();
            ctx.arc(sx + Math.cos(a) * d, sy + Math.sin(a) * d, Math.max(2.5, 11 * scale * fade), 0, PI2);
            ctx.fillStyle = "#dffef9";
            ctx.fill();
            ctx.strokeStyle = "#0e383b";
            ctx.lineWidth = Math.max(1.5, 3.5 * scale);
            ctx.stroke();
        }
    } else if (color === ANTHILL_BURST_COLORS.leaf) {
        // Crisp snap ring + 6 bold flat emerald leaf-shard triangles flying outward on shatter
        ctx.globalAlpha = 0.78 * fade;
        ctx.beginPath();
        ctx.arc(sx, sy, maxR * 0.68 * grown, 0, PI2);
        ctx.strokeStyle = "#14381e";
        ctx.lineWidth = Math.max(2, 6 * scale);
        ctx.stroke();
        ctx.strokeStyle = "#47bd58";
        ctx.lineWidth = Math.max(1.2, 3.2 * scale);
        ctx.stroke();

        ctx.globalAlpha = 0.94 * fade;
        for (let i = 0; i < 6; i++) {
            const a = (i * PI2) / 6;
            const d = maxR * (0.34 + 0.64 * grown);
            const cx = sx + Math.cos(a) * d, cy = sy + Math.sin(a) * d;
            const len = Math.max(6, 22 * scale), hw = Math.max(4, 10 * scale);
            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(a + 0.4);
            ctx.beginPath();
            ctx.moveTo(len, 0);
            ctx.lineTo(-len * 0.6, -hw);
            ctx.lineTo(-len * 0.6, hw);
            ctx.closePath();
            ctx.fillStyle = i % 2 ? "#9ef06c" : "#47bd58";
            ctx.fill();
            ctx.strokeStyle = "#14381e";
            ctx.lineWidth = Math.max(1.8, 4.2 * scale);
            ctx.stroke();
            ctx.restore();
        }
    } else if (color === ANTHILL_BURST_COLORS.pheromone) {
        ctx.globalAlpha = 0.92 * fade;
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
            const a = (i * PI2) / 6;
            const x = sx + Math.cos(a) * maxR * grown, y = sy + Math.sin(a) * maxR * grown;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.strokeStyle = "#10382e";
        ctx.lineWidth = Math.max(2.8, 8 * scale);
        ctx.stroke();
        ctx.strokeStyle = "#52e3b8";
        ctx.lineWidth = Math.max(1.6, 4.4 * scale);
        ctx.stroke();

        // 3 outward scent chevrons echoing the Pheromone Mark motif
        const cd = maxR * (grown + 0.22);
        const arm = Math.max(4, 11 * scale);
        ctx.beginPath();
        for (let i = 0; i < 3; i++) {
            const a = (i * PI2) / 3;
            const ox = Math.cos(a), oy = Math.sin(a), px = -oy, py = ox;
            const cx = sx + ox * cd, cy = sy + oy * cd;
            ctx.moveTo(cx - ox * arm * 0.5 + px * arm * 0.7, cy - oy * arm * 0.5 + py * arm * 0.7);
            ctx.lineTo(cx + ox * arm * 0.5, cy + oy * arm * 0.5);
            ctx.lineTo(cx - ox * arm * 0.5 - px * arm * 0.7, cy - oy * arm * 0.5 - py * arm * 0.7);
        }
        ctx.strokeStyle = "#10382e";
        ctx.lineWidth = Math.max(2.4, 6.5 * scale);
        ctx.stroke();
        ctx.strokeStyle = "#d6fff2";
        ctx.lineWidth = Math.max(1.4, 3.2 * scale);
        ctx.stroke();
    } else if (color === ANTHILL_BURST_COLORS.brood) {
        ctx.globalAlpha = 0.92 * fade;
        ctx.beginPath();
        ctx.arc(sx, sy, maxR * grown, 0, PI2);
        ctx.strokeStyle = "#24140c";
        ctx.lineWidth = Math.max(2.5, 7.5 * scale);
        ctx.stroke();
        ctx.strokeStyle = "#dba046";
        ctx.lineWidth = Math.max(1.5, 4 * scale);
        ctx.stroke();

        // 5 cracked ivory eggshell shards popping out
        for (let i = 0; i < 5; i++) {
            const a = (i * PI2) / 5 + 0.3;
            const d = maxR * (0.35 + 0.6 * grown);
            const r = Math.max(3, 10 * scale);
            ctx.beginPath();
            ctx.moveTo(sx + Math.cos(a) * (d + r), sy + Math.sin(a) * (d + r));
            ctx.lineTo(sx + Math.cos(a + 0.35) * (d - r * 0.4), sy + Math.sin(a + 0.35) * (d - r * 0.4));
            ctx.lineTo(sx + Math.cos(a - 0.35) * (d - r * 0.4), sy + Math.sin(a - 0.35) * (d - r * 0.4));
            ctx.closePath();
            ctx.fillStyle = "#f2e3c2";
            ctx.fill();
            ctx.strokeStyle = "#24140c";
            ctx.lineWidth = Math.max(1.4, 3.5 * scale);
            ctx.stroke();
        }
    }
    ctx.restore();
}
