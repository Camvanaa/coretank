import type { CoreId } from "../../../../shared/src";
import { talentTreeFor, type TalentTreeNode } from "../../../../shared/src/catalog/talentTree";

/**
 * Column and row of every talent. As in florr.io the columns are half a step apart, so that a talent stands beside or
 * diagonally above the one it needs and the branches wind upwards. A core's own talents stand in the middle.
 */
const GRID: Readonly<Record<string, readonly [column: number, row: number]>> = {
    "overload.1": [2, 0], "overload.2": [1, 1], "overload.3": [0, 2], expansion: [2, 2], edgerunner: [1, 3], bodycount: [0, 4],
    beacon: [6, 0], farlight: [7, 1], vigil: [5, 1], fellowship: [6, 2], homecoming: [4, 2], everlight: [5, 3],
    "ramming.1": [10, 0], "ramming.2": [9, 1], "ramming.3": [8, 2], "ramming.4": [9, 3], "ramming.5": [8, 4], "ramming.6": [9, 5], "ramming.7": [7, 5], cushion: [7, 3], thorns: [6, 4],
    "regeneration.1": [14, 0], "regeneration.2": [13, 1], "regeneration.3": [11, 1], "regeneration.4": [12, 2], "regeneration.5": [11, 3], "regeneration.6": [12, 4], "regeneration.7": [11, 5], aid: [10, 2], recycle: [10, 4],
    "health.1": [16, 0], "health.2": [15, 1], "health.3": [14, 2], "health.4": [13, 3], "health.5": [14, 4], "health.6": [15, 5], "health.7": [16, 4], armor: [15, 3], stable: [13, 5], lastStand: [16, 2],
    "core.active": [18, 0], "core.passive": [19, 1], "core.special": [17, 1],
    "reload.1": [20, 0], "reload.2": [21, 1], "reload.3": [20, 2], "reload.4": [18, 2], "reload.5": [19, 3], "reload.6": [18, 4], "reload.7": [17, 5], hot: [20, 4], hive: [17, 3],
    "penetration.1": [22, 0], "penetration.2": [23, 1], "penetration.3": [22, 2], "penetration.4": [21, 3], "penetration.5": [22, 4], "penetration.6": [23, 5], "penetration.7": [24, 4], hard: [23, 3], gimbal: [24, 2], drill: [21, 5], breaker: [25, 5],
    "bulletSpeed.1": [24, 0], "bulletSpeed.2": [25, 1], "bulletSpeed.3": [26, 2], "bulletSpeed.4": [27, 3], "bulletSpeed.5": [26, 4], "bulletSpeed.6": [28, 4], "bulletSpeed.7": [29, 5], range: [25, 3], eagle: [27, 5],
    "critical.1": [26, 0], "critical.2": [27, 1], "critical.3": [28, 2], "critical.4": [29, 3], "critical.5": [30, 4], "critical.6": [31, 5], "critical.7": [33, 5],
    "elementalPierce.1": [28, 0], "elementalPierce.2": [29, 1], "elementalPierce.3": [30, 2], "elementalPierce.4": [31, 3], "elementalPierce.5": [32, 4], "elementalPierce.6": [34, 4], "elementalPierce.7": [35, 5],
    "elementalDamage.1": [30, 0], "elementalDamage.2": [31, 1], "elementalDamage.3": [32, 2], "elementalDamage.4": [33, 3], "elementalDamage.5": [35, 3], "elementalDamage.6": [36, 4], "elementalDamage.7": [37, 5],
    "vision.1": [32, 0], "vision.2": [33, 1], "vision.3": [34, 2], "vision.4": [36, 2], "vision.5": [37, 3], "vision.6": [38, 4], "vision.7": [39, 5],
    "movement.1": [40, 0], "movement.2": [39, 1], "movement.3": [41, 1], "movement.4": [40, 2], "movement.5": [39, 3], "movement.6": [40, 4], "movement.7": [41, 5], pickup: [42, 2], winter: [38, 2], lunge: [41, 3],
    dash: [44, 0], pursuit: [45, 1], evasion: [43, 1], momentum: [44, 2], phase: [43, 3], twin: [44, 4], lasting: [42, 4],
};
const CORE_NODES = ["core.active", "core.passive", "core.special"] as const;

/** Between neighbouring columns at the bottom, and between rows; all lengths in pixels at a scale of 1. */
const STEP = 65;
/** From the tank up to the lowest row. */
const TRUNK = 120;
export const TALENT_LAST_COLUMN = Math.max(...Object.values(GRID).map(([column]) => column));
/** The view begins at the core's own talents, with health on the left and reload on the right. */
export const TALENT_FIRST_COLUMN = GRID["core.active"][0];
export const TALENT_STEP = STEP;
/** The radius of a node with its rim. */
export const TALENT_NODE_RADIUS = 38.5;
/** From the tank to the top and the bottom of the view. */
export const TALENT_ABOVE_TANK = TRUNK + 5 * STEP + TALENT_NODE_RADIUS + 16;
export const TALENT_BELOW_TANK = 112;
/** At least this much of the arch shows from side to side. */
export const TALENT_VIEW_WIDTH = 600;

export interface TalentSpot {
    readonly def: TalentTreeNode;
    readonly column: number;
    readonly row: number;
    /** The node it hangs from; null when it grows out of the tank. */
    readonly from: string | null;
}

/**
 * Where a place of the grid is while the view stands at column `pan`, from the tank, `y` downwards. The tree is an arch:
 * higher rows are wider, and the columns sink the further they are from the middle.
 */
export function talentPoint({ column, row }: Pick<TalentSpot, "column" | "row">, pan: number): { x: number; y: number } {
    const away = column - pan;
    return {
        x: away * STEP * (1 + row / 4),
        y: away * STEP * Math.tanh(away * STEP * 0.005) - row * STEP - TRUNK,
    };
}

/** Every node that `core` can buy. */
export function talentLayout(core: CoreId): readonly TalentSpot[] {
    return talentTreeFor(core).map((def) => {
        const [column, row] = GRID[def.kind === "core" ? CORE_NODES[def.level - 1] : def.id];
        return { def, column, row, from: def.requires[0] ?? null };
    });
}
