import { addLine, addLobes, addPolygon, circle } from "./groundShapes";
import { discs, part, shape, type BodyPart, type MobBody } from "./mobParts";

const PI = Math.PI;
const none = { outline: "none" } as const;
const STEEL = 0xd3d8de, STEEL_LINE = 0x80878f, WOOD = 0xb0793f, WOOD_LINE = 0x6d4520, CLOTH = 0xa3312b, CLOTH_LINE = 0x6b1c1a;
type Corner = readonly [number, number];

/** A thorn from its foot at `x`, `y`, pointing outwards. */
const thorn = (x: number, y: number, angle: number, length: number, half: number) => (path: Path2D): void => {
    const c = Math.cos(angle), s = Math.sin(angle);
    shape([[x - half * s, y + half * c], [x + length * c, y + length * s], [x + half * s, y - half * c]])(path);
};
const all = (...builds: ((path: Path2D) => void)[]) => (path: Path2D): void => builds.forEach((build) => build(path));

/** Things that the skills of the Supers leave on the ground or throw, for a radius of 1. The edge of a patch is where it begins to act. */
export const SUPER_LOOKS = {
    /** Long thorns that broke through the ground. `turn` makes neighbours differ. */
    thorns: (turn = 0) => ({ reach: 1.05, isUpright: true, parts: [
        part(0x7a6238, (path) => addPolygon(path, 0, 0, 18, turn, (i) => i % 2 ? 0.93 : 1), { outline: 0x574423, width: 0.6 }),
        ...[0, 1].map((ring) => part(ring ? 0x5a9a4e : 0x3f7a45, all(...Array.from({ length: ring ? 4 : 7 }, (_, i) => {
            const a = turn + ring * 0.4 + i * 2 * PI / (ring ? 4 : 7);
            return thorn(0.08 * Math.cos(a), 0.08 * Math.sin(a), a, ring ? 0.52 : 0.8, ring ? 0.15 : 0.17);
        })), { outline: 0x24502c, width: 0.6 })),
        part(0x5a9a4e, discs([0, 0, 0.17]), none),
        part(0xf6ecc6, all(...Array.from({ length: 7 }, (_, i) => {
            const a = turn + i * 2 * PI / 7;
            return thorn(0.62 * Math.cos(a), 0.62 * Math.sin(a), a, 0.26, 0.052);
        })), none),
    ] }),
    /** Thick smoke. The puffs drift a little with `now`. */
    smoke: (turn = 0, now = 0) => ({ reach: 1, isUpright: true, parts: [
        part(0x767d86, discs([0, 0, 0.84], ...Array.from({ length: 10 }, (_, i) => {
            const a = turn + i * 0.628 + 0.1 * Math.sin(now * 0.001 + i), r = 0.25 + 0.03 * Math.sin(now * 0.0016 + i * 2);
            return [(1 - r) * Math.cos(a), (1 - r) * Math.sin(a), r] as const;
        })), none),
        part(0x929aa4, discs(...Array.from({ length: 6 }, (_, i) => {
            const a = turn + 0.3 + i * 1.047 - now * 0.00012;
            return [0.5 * Math.cos(a), 0.5 * Math.sin(a), 0.25 + 0.03 * Math.sin(now * 0.0014 + i * 1.7)] as const;
        })), none),
        part(0xabb3bc, discs([0.1 * Math.cos(turn), 0.1 * Math.sin(turn), 0.24]), none),
    ] }),
    /** A whirl of sand, turning clockwise with `now`. */
    twister: (now = 0) => ({ reach: 1.05, isUpright: true, parts: [
        part(0xd9b978, (path) => addLobes(path, circle(0, 0, 0.9, now * 0.004), 0.42), { outline: 0x8f6f36, width: 0.9 }),
        ...([[0.72, 0xb48f4c, 0.006], [0.48, 0x97763b, 0.009], [0.25, 0x785b2a, 0.013]] as const).map(([r, color, speed]) => part(color, (path) => {
            for (let i = 0; i < 3; i++) {
                const a = now * speed + r * 5 + i * 2.094;
                path.moveTo(r * Math.cos(a), r * Math.sin(a));
                path.arc(0, 0, r, a, a + 1.35);
            }
        }, { isLine: true, width: 1.7 })),
    ] }),
    /** A lightning rod: a tripod with a copper ball, in the colours of the Pylon. */
    rod: () => ({ reach: 1.05, isUpright: true, parts: [
        part(0x6b727c, all(...[0, 1, 2].map((i) => (path: Path2D) => {
            const a = -PI / 2 + i * 2.094, c = Math.cos(a), s = Math.sin(a);
            shape([[-0.17 * s, 0.17 * c], [c - 0.11 * s, s + 0.11 * c], [c + 0.11 * s, s - 0.11 * c], [0.17 * s, -0.17 * c]])(path);
        }))),
        part(0xe8a33d, discs([0, 0, 0.52])),
        part(0x6ad1ff, discs([0, 0, 0.23]), { outline: 0x3a96c4, width: 0.8 }),
    ] }),
    /** An egg of a Sucker. `crack` shortly before it hatches. */
    egg: (crack = false) => ({ reach: 1.05, isUpright: true, parts: [
        part(0xe8b7c6, (path) => {
            path.moveTo(0, -1);
            path.bezierCurveTo(0.62, -1, 0.86, -0.1, 0.8, 0.28);
            path.bezierCurveTo(0.72, 0.8, 0.36, 1, 0, 1);
            path.bezierCurveTo(-0.36, 1, -0.72, 0.8, -0.8, 0.28);
            path.bezierCurveTo(-0.86, -0.1, -0.62, -1, 0, -1);
            path.closePath();
        }, { outline: 0x8f3b5a }),
        part(0xa23a5e, discs([-0.32, -0.28, 0.17], [0.3, 0.14, 0.21], [-0.2, 0.5, 0.13], [0.2, -0.56, 0.1]), none),
        ...(crack ? [part(0x57203a, (path) => addLine(path, [[-0.8, 0.05], [-0.42, -0.12], [-0.16, 0.14], [0.12, -0.16], [0.42, 0.06], [0.8, -0.08]]), { isLine: true, width: 0.9 })] : []),
    ] }),
    /** A spear that fell from the stands and stands in the ground, leaning over. Only its foot, of radius 1, is in the way. */
    spear: () => {
        // Along the shaft: `d` from the ground, `s` to its side
        const c = Math.cos(-1.15), l = Math.sin(-1.15), on = (d: number, s = 0) => [d * c - s * l, d * l + s * c] as const;
        return { reach: 4.4, isUpright: true, parts: [
            part(0x9c7a45, discs([0, 0.1, 0.8]), { outline: 0x6f5429, width: 0.6 }),
            part(0x6f5429, discs([0, 0.08, 0.5]), none),
            part(STEEL, shape([on(-0.15, -0.16), on(0.2, -0.42), on(1.05, -0.17), on(1.05, 0.17), on(0.2, 0.42), on(-0.15, 0.16)]), { outline: STEEL_LINE, width: 0.8 }),
            part(WOOD, shape([on(0.95, -0.17), on(3.75, -0.17), on(3.75, 0.17), on(0.95, 0.17)]), { outline: WOOD_LINE, width: 0.8 }),
            part(CLOTH, shape([on(3.4, 0.1), on(2.35, 0.1), on(2.2, 1.75), on(2.75, 1.4), on(3.2, 1.9)]), { outline: CLOTH_LINE, width: 0.8 }),
            part(STEEL, discs([...on(3.85), 0.3]), { outline: STEEL_LINE, width: 0.8 }),
        ] };
    },
} satisfies Record<string, (...args: never[]) => MobBody>;

/** Uneven, but the same for the same place. */
const jag = (i: number) => 0.72 + 0.28 * Math.abs(Math.sin(i * 12.9898) * 43758.5453 % 1);

const cracks = new Map<string, MobBody>();
/** A crack along a path of `length` with its full `width`, in world units from the origin to the right. */
export function crackBody(length: number, width: number, burning = false): MobBody {
    const key = `${Math.round(length)}:${width}:${burning}`;
    let body = cracks.get(key);
    if (!body) {
        if (cracks.size >= 64) cracks.clear();
        cracks.set(key, body = { reach: 1, parts: crack(length, width, burning) });
    }
    return body;
}

function crack(length: number, width: number, burning: boolean): BodyPart[] {
    const steps = Math.max(2, Math.round(length / 45)), half = width / 2;
    const edge = (share: number, seed: number): Corner[] => {
        const top: Corner[] = [], bottom: Corner[] = [];
        for (let i = 0; i <= steps; i++) {
            const x = length * i / steps, taper = share * half * (i % steps ? 1 : 0.35);
            top.push([x, -taper * jag(i + seed)]);
            bottom.push([x, taper * jag(i + seed + 40)]);
        }
        return [...top, ...bottom.reverse()];
    };
    return [
        part(burning ? 0xd9602b : 0x8a6a42, shape(edge(1, 1)), { outline: burning ? 0xd9602b : 0x5f4527, width: 0.8 }),
        part(burning ? 0xffa53a : 0x4a3420, shape(edge(0.62, 7)), none),
        part(burning ? 0xffe08a : 0x2c1e13, shape(edge(0.3, 13)), none),
    ];
}

/** Three small stars that circle above whoever has lost its balance, for a body with a radius of 1. */
export function dizzy(now: number): MobBody {
    return { reach: 1, parts: [part(0xffe869, all(...[0, 1, 2].map((i) => (path: Path2D) => {
        const a = now * 0.004 + i * 2.094, x = 0.62 * Math.cos(a), y = 0.62 * Math.sin(a);
        addPolygon(path, x, y, 10, -PI / 2 - now * 0.002, (corner) => corner % 2 ? 0.1 : 0.23);
    })), { outline: 0xa8862a, width: 0.7 })] };
}
