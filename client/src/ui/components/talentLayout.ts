import type { CoreId } from "../../../../shared/src";
import { talentTreeFor, type TalentTreeNode } from "../../../../shared/src/catalog/talentTree";

/**
 * Column and row of every talent. As in florr.io the columns are half a step apart, so that a talent stands beside or
 * diagonally above the one it needs and the branches wind upwards. A core's own talents stand in the middle.
 */
const GRID: Readonly<Record<string, readonly [column: number, row: number]>> = {
    beacon: [4, 0], farlight: [5, 1], vigil: [3, 1], fellowship: [4, 2], homecoming: [2, 2], everlight: [3, 3],
    "overload.1": [2, 0], "overload.2": [1, 1], "overload.3": [0, 2], edgerunner: [1, 3],
    "ramming.1": [8, 0], "ramming.2": [7, 1], "ramming.3": [6, 2], "ramming.4": [7, 3], "ramming.5": [6, 4], "ramming.6": [7, 5], "ramming.7": [5, 5], cushion: [5, 3], thorns: [4, 4],
    "regeneration.1": [12, 0], "regeneration.2": [11, 1], "regeneration.3": [9, 1], "regeneration.4": [10, 2], "regeneration.5": [9, 3], "regeneration.6": [10, 4], "regeneration.7": [9, 5], aid: [8, 2], recycle: [8, 4],
    "health.1": [14, 0], "health.2": [13, 1], "health.3": [12, 2], "health.4": [11, 3], "health.5": [12, 4], "health.6": [13, 5], "health.7": [14, 4], armor: [13, 3], stable: [11, 5], lastStand: [14, 2],
    "core.active": [16, 0], "core.passive": [17, 1], "core.special": [15, 1],
    "reload.1": [18, 0], "reload.2": [19, 1], "reload.3": [18, 2], "reload.4": [16, 2], "reload.5": [17, 3], "reload.6": [16, 4], "reload.7": [15, 5], hot: [18, 4], hive: [15, 3],
    "penetration.1": [20, 0], "penetration.2": [21, 1], "penetration.3": [20, 2], "penetration.4": [19, 3], "penetration.5": [20, 4], "penetration.6": [21, 5], "penetration.7": [22, 4], hard: [21, 3], drill: [19, 5], breaker: [23, 5],
    "bulletSpeed.1": [22, 0], "bulletSpeed.2": [23, 1], "bulletSpeed.3": [24, 2], "bulletSpeed.4": [25, 3], "bulletSpeed.5": [24, 4], "bulletSpeed.6": [26, 4], "bulletSpeed.7": [27, 5], range: [23, 3], eagle: [25, 5],
    "movement.1": [28, 0], "movement.2": [27, 1], "movement.3": [29, 1], "movement.4": [28, 2], "movement.5": [27, 3], "movement.6": [28, 4], "movement.7": [29, 5], pickup: [30, 2], winter: [26, 2], lunge: [29, 3],
    dash: [32, 0], pursuit: [33, 1], evasion: [31, 1], momentum: [32, 2], phase: [31, 3], twin: [32, 4], lasting: [30, 4],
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
export const TALENT_BELOW_TANK = 86;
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
